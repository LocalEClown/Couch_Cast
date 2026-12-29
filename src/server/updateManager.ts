import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AppUpdateStatus } from '../types/twitch.ts';
import { buildNativeUpdateSplashHtml } from '../utils/updateSplash.ts';
import {
  clearUpdateHandoff,
  readActiveUpdateHandoff,
  writeUpdateHandoff,
} from './updateHandoff.ts';
import {
  buildCleanAppImageSpawnEnv,
  buildDirectLatestReleaseUrls,
  DEFAULT_COUCHCAST_GITHUB_REPO,
  DEFAULT_UPDATE_POINTER,
  extractSha256FromText,
  isAllowedUpdateUrl,
  isNativeVersionCompatible,
  isNewerCommitAvailable,
  isNewerVersionAvailable,
  isValidGithubRepoSlug,
  normalizeGithubRepoSlug,
  normalizeUpdatePointerState,
  normalizeVersionTag,
  parseAndValidateTarArchive,
  parseSemver,
  resolveAssetDownloadTarget,
  sanitizeAppImageRelaunchArgs,
  selectReleaseBundleAssets,
  shouldSendGithubAuthForUrl,
  verifySha256Hex,
  type BundleManifest,
  type GitHubReleaseLike,
  type UpdatePointerState,
} from '../utils/appUpdater.ts';
import { logOperationError } from '../utils/errorLogger.ts';

const MAX_RELEASE_METADATA_BYTES = 256 * 1024;
const MAX_BUNDLE_ARCHIVE_BYTES = 64 * 1024 * 1024;

export interface UpdateManagerOptions {
  runtimeMode?: 'electron' | 'web';
  currentVersion?: string;
  nativeVersion?: string;
  activeOverrideVersion?: string | null;
  builtinRepo?: string;
  supportsHotSwap?: boolean;
  onRequestRelaunch?: () => void;
  onBeforeProcessExitRelaunch?: () => Promise<void> | void;
}

interface CachedCheckState {
  lastCheckedAt: string | null;
  updateAvailable: boolean;
  updateSource: 'release' | 'repository' | null;
  latestVersion: string | null;
  latestReleaseName: string | null;
  latestCommitSha: string | null;
  latestCommitDate: string | null;
  latestCommitUrl: string | null;
  remoteWorkflowStatus: 'queued' | 'in_progress' | 'completed' | null;
  remoteWorkflowConclusion: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  bundleSizeBytes: number | null;
  bundleDownloadUrl: string | null;
  checksumDownloadUrl: string | null;
  manifestDownloadUrl: string | null;
  requiresNativeUpdate: boolean;
  minNativeVersion: string | null;
  errorMessage: string | null;
}

export class UpdateManagerError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

function getUpdatesRootDir(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'couchcast', 'updates');
}

function resolveGithubToken(): string {
  return (process.env.COUCHCAST_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '').trim();
}

function migrateLegacyRepoSlug(slug: string): string {
  if (slug.toLowerCase() === 'localeclown/couchcast') {
    return DEFAULT_COUCHCAST_GITHUB_REPO;
  }
  return slug;
}

function stripGithubUrlPrefix(raw: unknown): string {
  let s = String(raw || '').trim();
  s = s.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '');
  s = s.replace(/\.git$/i, '').replace(/\/+$/, '');
  return migrateLegacyRepoSlug(s);
}

function readLocalBuildMeta(): { builtAtMs: number | null; commitSha: string | null } {
  const candidates = [
    path.resolve(process.cwd(), 'package.json'),
    path.resolve(process.cwd(), 'manifest.json'),
  ];
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        builtAt?: string;
        commitSha?: string;
      };
      const builtAtMs =
        typeof parsed.builtAt === 'string' && Number.isFinite(Date.parse(parsed.builtAt))
          ? Date.parse(parsed.builtAt)
          : fs.statSync(file).mtimeMs;
      const commitSha =
        typeof parsed.commitSha === 'string' && /^[a-f0-9]{7,40}$/i.test(parsed.commitSha.trim())
          ? parsed.commitSha.trim().toLowerCase()
          : null;
      return { builtAtMs, commitSha };
    } catch {
      // ignore metadata read errors
    }
  }
  return { builtAtMs: null, commitSha: null };
}

async function fetchAllowlistedBytes(
  rawUrl: string,
  maxBytes: number,
  accept = '*/*',
  githubToken = ''
): Promise<Buffer> {
  if (!isAllowedUpdateUrl(rawUrl)) {
    throw new UpdateManagerError(`Blocked untrusted update URL: ${rawUrl}`, 400);
  }

  let currentUrl = rawUrl;
  for (let redirects = 0; redirects < 4; redirects += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const headers: Record<string, string> = {
        Accept: accept,
        'User-Agent': 'CouchCast-Updater/1.0',
      };
      if (githubToken && shouldSendGithubAuthForUrl(currentUrl)) {
        headers.Authorization = `Bearer ${githubToken}`;
        headers['X-GitHub-Api-Version'] = '2022-11-28';
      }

      const res = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: 'manual',
        headers,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          throw new UpdateManagerError('GitHub returned redirect without Location header.', 502);
        }
        const resolvedNext = new URL(location, currentUrl).toString();
        if (!isAllowedUpdateUrl(resolvedNext)) {
          throw new UpdateManagerError(`Blocked redirect to untrusted host: ${resolvedNext}`, 400);
        }
        currentUrl = resolvedNext;
        continue;
      }

      if (!res.ok) {
        if (res.status === 401) {
          if (githubToken) {
            return await fetchAllowlistedBytes(rawUrl, maxBytes, accept, '');
          }
          throw new UpdateManagerError(
            'GitHub token was rejected. Check COUCHCAST_GITHUB_TOKEN permissions (Contents: Read-only).',
            401
          );
        }
        if (res.status === 404) {
          throw new UpdateManagerError('Requested GitHub update endpoint returned 404.', 404);
        }
        if (res.status === 403 || res.status === 429) {
          throw new UpdateManagerError(
            'GitHub API rate limit or permission check failed. Verify token access or try again shortly.',
            429
          );
        }
        throw new UpdateManagerError(`GitHub returned HTTP ${res.status}.`, 502);
      }

      const contentLength = Number(res.headers.get('content-length') || 0);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new UpdateManagerError('Remote update asset exceeds maximum size limit.', 413);
      }

      const arrayBuf = await res.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (buf.byteLength > maxBytes) {
        throw new UpdateManagerError('Downloaded update asset exceeds maximum size limit.', 413);
      }
      return buf;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new UpdateManagerError('Too many redirects while fetching GitHub update data.', 502);
}

export function createUpdateManager(options: UpdateManagerOptions) {
  const runtimeMode: 'electron' | 'web' = options.runtimeMode === 'electron' ? 'electron' : 'web';
  const builtinVersion = options.currentVersion || '1.0.0';
  const nativeVersion = options.nativeVersion || '1.0.0';
  const activeOverrideVersion = options.activeOverrideVersion || null;
  const builtinRepo = migrateLegacyRepoSlug(normalizeGithubRepoSlug(options.builtinRepo));

  const updatesRoot = getUpdatesRootDir();
  const pointerPath = path.join(updatesRoot, 'active.json');
  const versionsDir = path.join(updatesRoot, 'versions');
  const localBuildMeta = readLocalBuildMeta();

  let cachedCheck: CachedCheckState = {
    lastCheckedAt: null,
    updateAvailable: false,
    updateSource: null,
    latestVersion: null,
    latestReleaseName: null,
    latestCommitSha: null,
    latestCommitDate: null,
    latestCommitUrl: null,
    remoteWorkflowStatus: null,
    remoteWorkflowConclusion: null,
    releaseNotes: null,
    releaseUrl: null,
    bundleSizeBytes: null,
    bundleDownloadUrl: null,
    checksumDownloadUrl: null,
    manifestDownloadUrl: null,
    requiresNativeUpdate: false,
    minNativeVersion: null,
    errorMessage: null,
  };

  let installInFlight: Promise<AppUpdateStatus> | null = null;

  const readPointer = (): UpdatePointerState => {
    try {
      if (!fs.existsSync(pointerPath)) {
        return { ...DEFAULT_UPDATE_POINTER };
      }
      const raw = JSON.parse(fs.readFileSync(pointerPath, 'utf8'));
      const norm = normalizeUpdatePointerState(raw);
      return {
        ...norm,
        repo: migrateLegacyRepoSlug(norm.repo),
      };
    } catch {
      return { ...DEFAULT_UPDATE_POINTER };
    }
  };

  const writePointer = (next: UpdatePointerState): UpdatePointerState => {
    fs.mkdirSync(updatesRoot, { recursive: true });
    const clean = normalizeUpdatePointerState(next);
    const tmpPath = `${pointerPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, pointerPath);
    return clean;
  };

  const resolveEffectiveRepo = (pointer?: UpdatePointerState): string => {
    const p = pointer ?? readPointer();
    const envRepo = migrateLegacyRepoSlug(
      normalizeGithubRepoSlug(process.env.COUCHCAST_GITHUB_REPO)
    );
    return (
      migrateLegacyRepoSlug(p.repo) ||
      envRepo ||
      builtinRepo ||
      DEFAULT_COUCHCAST_GITHUB_REPO
    );
  };

  const getRunningVersion = (): string => {
    return activeOverrideVersion || builtinVersion;
  };

  const getStatus = (): AppUpdateStatus => {
    const pointer = readPointer();
    const envDefaultRepo =
      migrateLegacyRepoSlug(normalizeGithubRepoSlug(process.env.COUCHCAST_GITHUB_REPO)) ||
      builtinRepo ||
      DEFAULT_COUCHCAST_GITHUB_REPO;
    const effectiveRepo = resolveEffectiveRepo(pointer);
    const currentVersion = getRunningVersion();
    const patchSource: 'builtin' | 'local-override' = activeOverrideVersion
      ? 'local-override'
      : 'builtin';

    return {
      currentVersion,
      nativeVersion,
      runtimeMode,
      canSelfPatch: runtimeMode === 'electron',
      patchSource,
      activeOverrideVersion,
      pendingRestartVersion: pointer.pendingVersion,
      previousVersion: pointer.previousVersion,
      githubRepo: effectiveRepo,
      envDefaultRepo,
      lastCheckedAt: cachedCheck.lastCheckedAt,
      updateAvailable: cachedCheck.updateAvailable,
      updateSource: cachedCheck.updateSource,
      latestVersion: cachedCheck.latestVersion,
      latestReleaseName: cachedCheck.latestReleaseName,
      latestCommitSha: cachedCheck.latestCommitSha,
      latestCommitDate: cachedCheck.latestCommitDate,
      latestCommitUrl: cachedCheck.latestCommitUrl,
      remoteWorkflowStatus: cachedCheck.remoteWorkflowStatus,
      remoteWorkflowConclusion: cachedCheck.remoteWorkflowConclusion,
      releaseNotes: cachedCheck.releaseNotes,
      releaseUrl: cachedCheck.releaseUrl,
      bundleSizeBytes: cachedCheck.bundleSizeBytes,
      requiresNativeUpdate: cachedCheck.requiresNativeUpdate,
      minNativeVersion: cachedCheck.minNativeVersion,
      errorMessage: cachedCheck.errorMessage || pointer.lastRollbackReason || null,
    };
  };

  const setGithubRepo = (rawRepo: unknown): AppUpdateStatus => {
    const cleaned = stripGithubUrlPrefix(rawRepo);
    if (cleaned && !isValidGithubRepoSlug(cleaned)) {
      throw new UpdateManagerError(
        'Enter a valid GitHub repository in owner/repo format (for example: LocalEClown/Couch_Cast).',
        400
      );
    }
    const pointer = readPointer();
    writePointer({
      ...pointer,
      repo: cleaned ? normalizeGithubRepoSlug(cleaned) : '',
    });
    cachedCheck = {
      ...cachedCheck,
      lastCheckedAt: null,
      updateAvailable: false,
      updateSource: null,
      latestVersion: null,
      latestReleaseName: null,
      latestCommitSha: null,
      latestCommitDate: null,
      latestCommitUrl: null,
      remoteWorkflowStatus: null,
      remoteWorkflowConclusion: null,
      releaseNotes: null,
      releaseUrl: null,
      bundleSizeBytes: null,
      bundleDownloadUrl: null,
      checksumDownloadUrl: null,
      manifestDownloadUrl: null,
      requiresNativeUpdate: false,
      minNativeVersion: null,
      errorMessage: null,
    };
    return getStatus();
  };

  const inspectRepositoryHead = async (
    repo: string,
    githubToken: string,
    pointer: UpdatePointerState
  ): Promise<{
    branch: string;
    commitSha: string;
    shortSha: string;
    commitDate: string | null;
    commitTitle: string;
    commitMessage: string;
    commitUrl: string | null;
    remoteVersion: string;
    updateAvailable: boolean;
    workflowStatus: 'queued' | 'in_progress' | 'completed' | null;
    workflowConclusion: string | null;
  }> => {
    const repoMetaBuf = await fetchAllowlistedBytes(
      `https://api.github.com/repos/${repo}`,
      MAX_RELEASE_METADATA_BYTES,
      'application/vnd.github+json',
      githubToken
    );
    const repoMeta = JSON.parse(repoMetaBuf.toString('utf8')) as {
      default_branch?: string;
    };
    const branch = (repoMeta.default_branch || 'main').trim();

    const commitBuf = await fetchAllowlistedBytes(
      `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`,
      MAX_RELEASE_METADATA_BYTES,
      'application/vnd.github+json',
      githubToken
    );
    const commitJson = JSON.parse(commitBuf.toString('utf8')) as {
      sha?: string;
      html_url?: string;
      commit?: {
        message?: string;
        committer?: { date?: string };
        author?: { date?: string };
      };
    };

    const commitSha = String(commitJson.sha || '').trim().toLowerCase();
    const shortSha = commitSha.slice(0, 7) || 'head';
    const commitDate =
      commitJson.commit?.committer?.date || commitJson.commit?.author?.date || null;
    const rawMsg = String(commitJson.commit?.message || '').trim();
    const commitTitle = rawMsg.split('\n')[0].slice(0, 120) || `Commit ${shortSha}`;
    const commitUrl =
      commitJson.html_url && isAllowedUpdateUrl(commitJson.html_url)
        ? commitJson.html_url
        : `https://github.com/${repo}/commits/${branch}`;

    let remoteVersion = getRunningVersion();
    try {
      const pkgBuf = await fetchAllowlistedBytes(
        `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch)}/package.json`,
        MAX_RELEASE_METADATA_BYTES,
        'application/json',
        ''
      );
      const pkg = JSON.parse(pkgBuf.toString('utf8')) as { version?: string };
      if (pkg.version && parseSemver(pkg.version)) {
        remoteVersion = normalizeVersionTag(pkg.version);
      }
    } catch {
      // Optional remote package.json lookup failed; fall back cleanly
    }

    let workflowStatus: 'queued' | 'in_progress' | 'completed' | null = null;
    let workflowConclusion: string | null = null;
    try {
      const runsBuf = await fetchAllowlistedBytes(
        `https://api.github.com/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=1`,
        MAX_RELEASE_METADATA_BYTES,
        'application/vnd.github+json',
        githubToken
      );
      const runsJson = JSON.parse(runsBuf.toString('utf8')) as {
        workflow_runs?: Array<{ status?: string; conclusion?: string | null }>;
      };
      const latestRun = runsJson.workflow_runs?.[0];
      if (
        latestRun?.status === 'queued' ||
        latestRun?.status === 'in_progress' ||
        latestRun?.status === 'completed'
      ) {
        workflowStatus = latestRun.status;
        workflowConclusion = latestRun.conclusion ?? null;
      }
    } catch {
      // Best-effort GitHub Actions status lookup
    }

    const updateAvailable = isNewerCommitAvailable({
      currentCommitSha: pointer.activeCommitSha || localBuildMeta.commitSha,
      remoteCommitSha: commitSha,
      currentVersion: getRunningVersion(),
      remoteVersion,
      localTimestampMs: localBuildMeta.builtAtMs,
      remoteCommitDate: commitDate,
    });

    return {
      branch,
      commitSha,
      shortSha,
      commitDate,
      commitTitle,
      commitMessage: rawMsg.slice(0, 1200),
      commitUrl,
      remoteVersion,
      updateAvailable,
      workflowStatus,
      workflowConclusion,
    };
  };

  const checkForUpdates = async (overrideRepo?: unknown): Promise<AppUpdateStatus> => {
    if (overrideRepo !== undefined && String(overrideRepo).trim() !== '') {
      setGithubRepo(overrideRepo);
    }
    const pointer = readPointer();
    const repo = resolveEffectiveRepo(pointer);
    if (!repo) {
      throw new UpdateManagerError(
        'Configure a GitHub repository (owner/repo) first before checking for updates.',
        400
      );
    }

    const githubToken = resolveGithubToken();
    const hasToken = Boolean(githubToken);
    const releaseApiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    try {
      let release: GitHubReleaseLike | null = null;
      try {
        const rawBuf = await fetchAllowlistedBytes(
          releaseApiUrl,
          MAX_RELEASE_METADATA_BYTES,
          'application/vnd.github+json',
          githubToken
        );
        release = JSON.parse(rawBuf.toString('utf8')) as GitHubReleaseLike;
      } catch (err: unknown) {
        if (err instanceof UpdateManagerError && err.statusCode === 404) {
          const listApiUrl = `https://api.github.com/repos/${repo}/releases?per_page=5`;
          try {
            const listBuf = await fetchAllowlistedBytes(
              listApiUrl,
              MAX_RELEASE_METADATA_BYTES,
              'application/vnd.github+json',
              githubToken
            );
            const list = JSON.parse(listBuf.toString('utf8'));
            if (Array.isArray(list) && list.length > 0) {
              const candidate =
                list.find((r: { draft?: boolean; tag_name?: string; name?: string }) => !r.draft) ||
                list[0];
              if (candidate) {
                release = candidate as GitHubReleaseLike;
              }
            }
          } catch {
            // Fall through to CDN manifest / repository branch commit check below
          }
        } else if (err instanceof UpdateManagerError && err.statusCode === 401) {
          throw err;
        } else {
          // Fall through to direct GitHub Releases CDN fallback when REST API is rate-limited or unreachable
        }
      }

      // Direct GitHub Releases CDN fallback (works even if api.github.com is rate-limited)
      if (!release) {
        const directUrls = buildDirectLatestReleaseUrls(repo);
        if (directUrls) {
          try {
            const manifestBuf = await fetchAllowlistedBytes(
              directUrls.manifestUrl,
              MAX_RELEASE_METADATA_BYTES,
              'application/json',
              ''
            );
            const manifest = JSON.parse(manifestBuf.toString('utf8')) as BundleManifest;
            if (manifest.version && parseSemver(manifest.version)) {
              const latestVersion = normalizeVersionTag(manifest.version);
              const minNativeVersion =
                manifest.minNativeVersion && parseSemver(manifest.minNativeVersion)
                  ? normalizeVersionTag(manifest.minNativeVersion)
                  : null;
              const runningVersion = getRunningVersion();
              const updateAvailable = isNewerVersionAvailable(runningVersion, latestVersion);
              const requiresNativeUpdate = !isNativeVersionCompatible(
                nativeVersion,
                minNativeVersion
              );
              cachedCheck = {
                lastCheckedAt: new Date().toISOString(),
                updateAvailable,
                updateSource: 'release',
                latestVersion,
                latestReleaseName: `CouchCast v${latestVersion}`,
                latestCommitSha: null,
                latestCommitDate: null,
                latestCommitUrl: null,
                remoteWorkflowStatus: null,
                remoteWorkflowConclusion: null,
                releaseNotes: manifest.builtAt ? `Published ${manifest.builtAt}` : null,
                releaseUrl: directUrls.releaseUrl,
                bundleSizeBytes:
                  typeof manifest.sizeBytes === 'number' && Number.isFinite(manifest.sizeBytes)
                    ? manifest.sizeBytes
                    : null,
                bundleDownloadUrl: directUrls.bundleUrl,
                checksumDownloadUrl: directUrls.checksumUrl,
                manifestDownloadUrl: directUrls.manifestUrl,
                requiresNativeUpdate,
                minNativeVersion,
                errorMessage: null,
              };
              return getStatus();
            }
          } catch {
            // No published latest CDN bundle yet; fall through to repository commit check
          }
        }
      }

      // No GitHub Releases published yet (normal when exporting directly to the GitHub repository):
      // check the repository's default branch commits cleanly instead of failing with a 404 error.
      if (!release) {
        const repoHead = await inspectRepositoryHead(repo, githubToken, pointer);
        cachedCheck = {
          lastCheckedAt: new Date().toISOString(),
          updateAvailable: repoHead.updateAvailable,
          updateSource: 'repository',
          latestVersion: repoHead.remoteVersion,
          latestReleaseName: `${repoHead.branch} @ ${repoHead.shortSha} — ${repoHead.commitTitle}`,
          latestCommitSha: repoHead.shortSha,
          latestCommitDate: repoHead.commitDate,
          latestCommitUrl: repoHead.commitUrl,
          remoteWorkflowStatus: repoHead.workflowStatus,
          remoteWorkflowConclusion: repoHead.workflowConclusion,
          releaseNotes: repoHead.commitMessage || null,
          releaseUrl: repoHead.commitUrl,
          bundleSizeBytes: null,
          bundleDownloadUrl: null,
          checksumDownloadUrl: null,
          manifestDownloadUrl: null,
          requiresNativeUpdate: false,
          minNativeVersion: null,
          errorMessage: null,
        };
        return getStatus();
      }

      const latestVersion = normalizeVersionTag(release.tag_name || release.name || '');
      if (!parseSemver(latestVersion)) {
        throw new UpdateManagerError(
          `Latest GitHub release tag "${release.tag_name || 'unknown'}" is not a valid semver version.`,
          502
        );
      }

      const { bundleAsset, checksumAsset, manifestAsset } = selectReleaseBundleAssets(release);
      const bundleDownloadUrl = resolveAssetDownloadTarget(bundleAsset, hasToken);
      const checksumDownloadUrl = resolveAssetDownloadTarget(checksumAsset, hasToken);
      const manifestDownloadUrl = resolveAssetDownloadTarget(manifestAsset, hasToken);

      let minNativeVersion: string | null = null;
      if (manifestDownloadUrl) {
        try {
          const manifestBuf = await fetchAllowlistedBytes(
            manifestDownloadUrl,
            MAX_RELEASE_METADATA_BYTES,
            hasToken ? 'application/octet-stream' : 'application/json',
            githubToken
          );
          const manifest = JSON.parse(manifestBuf.toString('utf8')) as BundleManifest;
          if (manifest.minNativeVersion && parseSemver(manifest.minNativeVersion)) {
            minNativeVersion = normalizeVersionTag(manifest.minNativeVersion);
          }
        } catch {
          // Optional remote manifest lookup failure falls back to in-bundle manifest
        }
      }

      const runningVersion = getRunningVersion();
      const updateAvailable = isNewerVersionAvailable(runningVersion, latestVersion);
      const requiresNativeUpdate = !isNativeVersionCompatible(nativeVersion, minNativeVersion);
      const safeReleaseUrl =
        release.html_url && isAllowedUpdateUrl(release.html_url) ? release.html_url : null;

      cachedCheck = {
        lastCheckedAt: new Date().toISOString(),
        updateAvailable,
        updateSource: 'release',
        latestVersion,
        latestReleaseName: release.name ? String(release.name).slice(0, 120) : `v${latestVersion}`,
        latestCommitSha: null,
        latestCommitDate: null,
        latestCommitUrl: null,
        remoteWorkflowStatus: null,
        remoteWorkflowConclusion: null,
        releaseNotes: release.body ? String(release.body).trim().slice(0, 1200) : null,
        releaseUrl: safeReleaseUrl,
        bundleSizeBytes: typeof bundleAsset?.size === 'number' ? bundleAsset.size : null,
        bundleDownloadUrl,
        checksumDownloadUrl,
        manifestDownloadUrl,
        requiresNativeUpdate,
        minNativeVersion,
        errorMessage: null,
      };
      return getStatus();
    } catch (error: unknown) {
      const message =
        error instanceof UpdateManagerError
          ? error.message
          : 'Unable to check GitHub repository updates right now.';
      cachedCheck = {
        ...cachedCheck,
        lastCheckedAt: new Date().toISOString(),
        errorMessage: message,
      };
      throw error;
    }
  };

  const pruneUnusedVersions = (pointer: UpdatePointerState) => {
    if (!fs.existsSync(versionsDir)) return;
    const keep = new Set(
      [pointer.activeVersion, pointer.pendingVersion, pointer.previousVersion, activeOverrideVersion]
        .filter((v): v is string => Boolean(v))
    );
    try {
      for (const entry of fs.readdirSync(versionsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.staging-') || !keep.has(entry.name)) {
          fs.rmSync(path.join(versionsDir, entry.name), { recursive: true, force: true });
        }
      }
    } catch {
      // ignore cleanup errors
    }
  };

  const performInstallLatest = async (): Promise<AppUpdateStatus> => {
    if (runtimeMode !== 'electron') {
      throw new UpdateManagerError(
        'In-app UI & API bundle patching runs inside the CouchCast Linux AppImage. Use npm run build:bundle to build a release bundle.',
        400
      );
    }

    const cacheFresh =
      cachedCheck.lastCheckedAt !== null &&
      Date.now() - Date.parse(cachedCheck.lastCheckedAt) < 5 * 60_000 &&
      Boolean(cachedCheck.bundleDownloadUrl);
    if (!cacheFresh) {
      await checkForUpdates();
    }

    if (!cachedCheck.latestVersion) {
      throw new UpdateManagerError('No update metadata available from GitHub.', 502);
    }
    if (!cachedCheck.updateAvailable) {
      return getStatus();
    }
    if (cachedCheck.requiresNativeUpdate) {
      throw new UpdateManagerError(
        `Release v${cachedCheck.latestVersion} requires AppImage shell v${cachedCheck.minNativeVersion} or newer.`,
        409
      );
    }
    if (!cachedCheck.bundleDownloadUrl) {
      if (cachedCheck.updateSource === 'repository') {
        const shaLabel = cachedCheck.latestCommitSha ? ` (${cachedCheck.latestCommitSha})` : '';
        if (
          cachedCheck.remoteWorkflowStatus === 'queued' ||
          cachedCheck.remoteWorkflowStatus === 'in_progress'
        ) {
          throw new UpdateManagerError(
            `GitHub Actions is currently building the update bundle for commit${shaLabel}. Try again in ~30 seconds.`,
            409
          );
        }
        throw new UpdateManagerError(
          `Commit${shaLabel} is on GitHub, but no prebuilt Release bundle has been published yet. Trigger "Publish CouchCast Update Bundle" in GitHub Actions to publish a downloadable Release bundle.`,
          409
        );
      }
      throw new UpdateManagerError(
        `Release v${cachedCheck.latestVersion} is missing the couchcast-bundle.tar.gz asset.`,
        404
      );
    }

    const githubToken = resolveGithubToken();
    const hasToken = Boolean(githubToken);

    let expectedSha256: string | null = null;
    if (cachedCheck.checksumDownloadUrl) {
      const shaBuf = await fetchAllowlistedBytes(
        cachedCheck.checksumDownloadUrl,
        MAX_RELEASE_METADATA_BYTES,
        hasToken ? 'application/octet-stream' : 'text/plain',
        githubToken
      );
      expectedSha256 = extractSha256FromText(shaBuf.toString('utf8'));
    } else if (cachedCheck.manifestDownloadUrl) {
      const manBuf = await fetchAllowlistedBytes(
        cachedCheck.manifestDownloadUrl,
        MAX_RELEASE_METADATA_BYTES,
        hasToken ? 'application/octet-stream' : 'application/json',
        githubToken
      );
      const manifest = JSON.parse(manBuf.toString('utf8')) as BundleManifest;
      expectedSha256 = manifest.sha256 ? extractSha256FromText(manifest.sha256) : null;
    }

    if (!expectedSha256) {
      throw new UpdateManagerError(
        `Release v${cachedCheck.latestVersion} is missing a verified SHA-256 checksum asset.`,
        422
      );
    }

    const archiveBuf = await fetchAllowlistedBytes(
      cachedCheck.bundleDownloadUrl,
      MAX_BUNDLE_ARCHIVE_BYTES,
      'application/octet-stream',
      githubToken
    );

    if (!verifySha256Hex(archiveBuf, expectedSha256)) {
      throw new UpdateManagerError(
        'Downloaded update bundle failed SHA-256 integrity verification.',
        422
      );
    }

    const isGzip = archiveBuf.length >= 2 && archiveBuf[0] === 0x1f && archiveBuf[1] === 0x8b;
    const tarBytes = isGzip
      ? zlib.gunzipSync(archiveBuf, { maxOutputLength: MAX_BUNDLE_ARCHIVE_BYTES })
      : archiveBuf;

    const entries = parseAndValidateTarArchive(tarBytes);
    const hasDistIndex = entries.some((entry) => entry.name === 'dist/index.html');
    const hasApiServer = entries.some((entry) => entry.name === 'api-server.cjs');
    if (!hasDistIndex || !hasApiServer) {
      throw new UpdateManagerError(
        'Update bundle is incomplete (missing compiled UI or API server bundle).',
        422
      );
    }

    const manifestEntry = entries.find((entry) => entry.name === 'manifest.json');
    let bundleVersion = cachedCheck.latestVersion;
    if (manifestEntry) {
      try {
        const parsedMan = JSON.parse(
          Buffer.from(manifestEntry.data).toString('utf8')
        ) as BundleManifest;
        if (parsedMan.minNativeVersion && !isNativeVersionCompatible(nativeVersion, parsedMan.minNativeVersion)) {
          throw new UpdateManagerError(
            `Update v${bundleVersion} requires AppImage shell v${parsedMan.minNativeVersion}.`,
            409
          );
        }
        if (parsedMan.version && parseSemver(parsedMan.version)) {
          bundleVersion = normalizeVersionTag(parsedMan.version);
        }
      } catch (err) {
        if (err instanceof UpdateManagerError) throw err;
      }
    }

    fs.mkdirSync(versionsDir, { recursive: true });
    const stageDir = path.join(versionsDir, `.staging-${bundleVersion}-${process.pid}`);
    const targetDir = path.join(versionsDir, bundleVersion);

    fs.rmSync(stageDir, { recursive: true, force: true });
    fs.mkdirSync(stageDir, { recursive: true });

    try {
      for (const entry of entries) {
        const destPath = path.resolve(stageDir, entry.name);
        if (!destPath.startsWith(stageDir + path.sep)) {
          throw new UpdateManagerError(`Blocked unsafe extraction path: ${entry.name}`, 400);
        }
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, entry.data, { mode: entry.mode || 0o644 });
      }

      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.renameSync(stageDir, targetDir);

      const prev = readPointer();
      const nextPointer = writePointer({
        ...prev,
        pendingVersion: bundleVersion,
        pendingCommitSha: cachedCheck.latestCommitSha || prev.pendingCommitSha || null,
        lastRollbackReason: null,
      });
      pruneUnusedVersions(nextPointer);

      cachedCheck = {
        ...cachedCheck,
        errorMessage: null,
      };
      return getStatus();
    } catch (error) {
      fs.rmSync(stageDir, { recursive: true, force: true });
      throw error;
    }
  };

  const installLatestUpdate = (): Promise<AppUpdateStatus> => {
    if (installInFlight) return installInFlight;
    installInFlight = performInstallLatest().finally(() => {
      installInFlight = null;
    });
    return installInFlight;
  };

  const restoreBuiltinVersion = (): AppUpdateStatus => {
    const prev = readPointer();
    writePointer({
      ...prev,
      activeVersion: null,
      pendingVersion: null,
      previousVersion: null,
      bootAttempts: 0,
      lastRollbackReason: null,
    });
    return getStatus();
  };

  type ElectronWindowLike = {
    isDestroyed?: () => boolean;
    close?: () => void;
    showInactive?: () => void;
    show?: () => void;
    getBounds?: () => { x: number; y: number; width: number; height: number };
    setAlwaysOnTop?: (flag: boolean, level?: string) => void;
    loadURL?: (url: string) => Promise<void>;
    once?: (event: string, cb: () => void) => void;
  };

  type ElectronModuleLike = {
    app?: {
      exit?: (code?: number) => void;
      releaseSingleInstanceLock?: () => void;
      relaunch?: (opts?: { args?: string[] }) => void;
    };
    BrowserWindow?: {
      new (opts: Record<string, unknown>): ElectronWindowLike;
      getAllWindows?: () => ElectronWindowLike[];
    };
  };

  const loadElectronModule = (): ElectronModuleLike | null => {
    if (!process.versions?.electron) return null;
    try {
      const baseFile =
        typeof __filename === 'string' && __filename
          ? __filename
          : path.join(process.cwd(), 'package.json');
      const req = createRequire(baseFile);
      return req('electron') as ElectronModuleLike;
    } catch {
      return null;
    }
  };

  const openElectronNativeSplashWindow = async (
    fromVersion: string,
    toVersion: string
  ): Promise<{ splashWin: ElectronWindowLike | null; electronMod: ElectronModuleLike | null }> => {
    const electronMod = loadElectronModule();
    const BrowserWindowCtor = electronMod?.BrowserWindow;
    if (!BrowserWindowCtor) {
      return { splashWin: null, electronMod };
    }
    try {
      const existingWin = BrowserWindowCtor.getAllWindows?.().find(
        (win) => !win.isDestroyed?.()
      );
      const bounds = existingWin?.getBounds?.();
      const splashWin = new BrowserWindowCtor({
        ...(bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : {}),
        fullscreen: true,
        center: true,
        useContentSize: true,
        frame: false,
        transparent: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        focusable: false,
        resizable: false,
        movable: false,
        backgroundColor: '#0B0E14',
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      splashWin.setAlwaysOnTop?.(true, 'screen-saver');

      const splashHtml = buildNativeUpdateSplashHtml({
        fromVersion,
        toVersion,
        phase: 'applying',
      });
      const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`;
      const loadPromise = splashWin.loadURL?.(dataUrl) ?? Promise.resolve();
      await Promise.race([
        loadPromise.catch(() => undefined),
        new Promise<void>((resolve) => {
          setTimeout(resolve, 600);
        }),
      ]);
      if (!splashWin.isDestroyed?.()) {
        splashWin.setAlwaysOnTop?.(true, 'screen-saver');
        if (typeof splashWin.showInactive === 'function') {
          splashWin.showInactive();
        } else {
          splashWin.show?.();
        }
      }
      return { splashWin, electronMod };
    } catch (err) {
      logOperationError('updates.nativeSplash', err);
      return { splashWin: null, electronMod };
    }
  };

  const relaunchAppImageDirectly = async (
    fromVersion: string,
    toVersion: string
  ): Promise<boolean> => {
    const rawAppImage = (process.env.APPIMAGE || '').trim();
    if (!rawAppImage) return false;
    try {
      const appImagePath = path.resolve(rawAppImage);
      if (!fs.existsSync(appImagePath) || !fs.statSync(appImagePath).isFile()) {
        return false;
      }

      const { splashWin, electronMod } = await openElectronNativeSplashWindow(
        fromVersion,
        toVersion
      );
      writeUpdateHandoff({
        fromVersion,
        toVersion,
        pid: process.pid,
      });

      try {
        await options.onBeforeProcessExitRelaunch?.();
      } catch {
        // ignore server close errors prior to spawn
      }

      const cleanArgs = sanitizeAppImageRelaunchArgs(process.argv, {
        appDir: process.env.APPDIR || null,
      });
      const relaunchArgs = [...cleanArgs, '--update-relaunch'];

      // Release Electron's single-instance lock BEFORE spawning the new AppImage so
      // even older installed AppImage binaries can acquire it immediately without quitting.
      try {
        electronMod?.app?.releaseSingleInstanceLock?.();
      } catch {
        // ignore if unavailable on older runtimes
      }

      let spawnFailed = false;
      const child = spawn(appImagePath, relaunchArgs, {
        detached: true,
        stdio: 'ignore',
        env: buildCleanAppImageSpawnEnv(process.env),
      });
      child.once('error', (err) => {
        spawnFailed = true;
        logOperationError('updates.relaunchAppImageSpawnError', err);
        try {
          electronMod?.app?.relaunch?.({ args: relaunchArgs });
        } catch {
          // ignore fallback relaunch error
        }
      });
      child.unref();

      // Keep the splash screen visibly on top until the newly launched AppImage renders its splash
      const startedAt = Date.now();
      const maxWaitMs = 20_000;
      const pollTimer = setInterval(() => {
        const handoff = readActiveUpdateHandoff();
        const timedOut = Date.now() - startedAt >= maxWaitMs;
        if ((handoff && handoff.ready) || timedOut || spawnFailed) {
          clearInterval(pollTimer);
          setTimeout(
            () => {
              clearUpdateHandoff();
              try {
                if (splashWin && !splashWin.isDestroyed?.()) {
                  splashWin.close?.();
                }
              } catch {
                // ignore splash close errors
              }
              if (typeof electronMod?.app?.exit === 'function') {
                electronMod.app.exit(0);
              } else {
                process.exit(0);
              }
            },
            handoff && handoff.ready ? 180 : 0
          );
        }
      }, 80);
      return true;
    } catch (err) {
      logOperationError('updates.relaunchAppImageDirect', err);
      return false;
    }
  };

  const requestRestart = (): { restarting: boolean; pendingVersion: string | null } => {
    const pointer = readPointer();
    const fromVersion = getRunningVersion();
    const toVersion = pointer.pendingVersion || cachedCheck.latestVersion || fromVersion;
    const canDirectRelaunch =
      runtimeMode === 'electron' && Boolean((process.env.APPIMAGE || '').trim());
    if (runtimeMode !== 'electron' || (!options.onRequestRelaunch && !canDirectRelaunch)) {
      return {
        restarting: false,
        pendingVersion: pointer.pendingVersion,
      };
    }
    setTimeout(() => {
      void (async () => {
        try {
          if (options.supportsHotSwap && options.onRequestRelaunch) {
            options.onRequestRelaunch();
            return;
          }
          // Older AppImage launchers have a broken app.relaunch() pointing at the dying FUSE mount;
          // spawn process.env.APPIMAGE directly with a clean environment and an overlapping splash.
          if (await relaunchAppImageDirectly(fromVersion, toVersion)) {
            return;
          }
          writeUpdateHandoff({
            fromVersion,
            toVersion,
            pid: process.pid,
          });
          options.onRequestRelaunch?.();
        } catch (err) {
          logOperationError('updates.relaunch', err);
        }
      })();
    }, 120);
    return {
      restarting: true,
      pendingVersion: pointer.pendingVersion,
    };
  };

  const checkAndUpdate = async (): Promise<AppUpdateStatus> => {
    const checked = await checkForUpdates();
    if (!checked.updateAvailable || checked.requiresNativeUpdate) {
      return checked;
    }
    if (runtimeMode !== 'electron') {
      return checked;
    }
    return installLatestUpdate();
  };

  return {
    getStatus,
    setGithubRepo,
    checkForUpdates,
    installLatestUpdate,
    checkAndUpdate,
    restoreBuiltinVersion,
    requestRestart,
  };
}
