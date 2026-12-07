import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AppUpdateStatus } from '../types/twitch.ts';
import {
  DEFAULT_COUCHCAST_GITHUB_REPO,
  DEFAULT_UPDATE_POINTER,
  extractSha256FromText,
  isAllowedUpdateUrl,
  isNativeVersionCompatible,
  isNewerVersionAvailable,
  isValidGithubRepoSlug,
  normalizeGithubRepoSlug,
  normalizeUpdatePointerState,
  normalizeVersionTag,
  parseAndValidateTarArchive,
  parseSemver,
  resolveAssetDownloadTarget,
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
  onRequestRelaunch?: () => void;
}

interface CachedCheckState {
  lastCheckedAt: string | null;
  updateAvailable: boolean;
  latestVersion: string | null;
  latestReleaseName: string | null;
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
            // Token in environment was rejected or not authorized for this repo.
            // Retry without token since public repositories do not require authentication:
            return await fetchAllowlistedBytes(rawUrl, maxBytes, accept, '');
          }
          throw new UpdateManagerError(
            'GitHub token was rejected. Check COUCHCAST_GITHUB_TOKEN permissions (Contents: Read-only).',
            401
          );
        }
        if (res.status === 404) {
          throw new UpdateManagerError(
            githubToken
              ? 'No published update bundle found on GitHub yet.'
              : 'No published update bundle found yet (if you just exported to GitHub, wait ~20 seconds for Actions to finish building the release).',
            404
          );
        }
        if (res.status === 403 || res.status === 429) {
          throw new UpdateManagerError(
            'GitHub Releases rate limit or permission check failed. Verify token access or try again shortly.',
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

  throw new UpdateManagerError('Too many redirects while fetching GitHub Release.', 502);
}

export function createUpdateManager(options: UpdateManagerOptions) {
  const runtimeMode: 'electron' | 'web' = options.runtimeMode === 'electron' ? 'electron' : 'web';
  const builtinVersion = options.currentVersion || '1.0.0';
  const nativeVersion = options.nativeVersion || '1.0.0';
  const activeOverrideVersion = options.activeOverrideVersion || null;
  const builtinRepo = normalizeGithubRepoSlug(options.builtinRepo);

  const updatesRoot = getUpdatesRootDir();
  const pointerPath = path.join(updatesRoot, 'active.json');
  const versionsDir = path.join(updatesRoot, 'versions');

  let cachedCheck: CachedCheckState = {
    lastCheckedAt: null,
    updateAvailable: false,
    latestVersion: null,
    latestReleaseName: null,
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
      return normalizeUpdatePointerState(raw);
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
    return (
      p.repo ||
      normalizeGithubRepoSlug(process.env.COUCHCAST_GITHUB_REPO) ||
      builtinRepo ||
      DEFAULT_COUCHCAST_GITHUB_REPO
    );
  };

  const getRunningVersion = (pointer: UpdatePointerState): string => {
    return activeOverrideVersion || pointer.activeVersion || builtinVersion;
  };

  const getStatus = (): AppUpdateStatus => {
    const pointer = readPointer();
    const envDefaultRepo =
      normalizeGithubRepoSlug(process.env.COUCHCAST_GITHUB_REPO) ||
      builtinRepo ||
      DEFAULT_COUCHCAST_GITHUB_REPO;
    const effectiveRepo = resolveEffectiveRepo(pointer);
    const currentVersion = getRunningVersion(pointer);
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
      latestVersion: cachedCheck.latestVersion,
      latestReleaseName: cachedCheck.latestReleaseName,
      releaseNotes: cachedCheck.releaseNotes,
      releaseUrl: cachedCheck.releaseUrl,
      bundleSizeBytes: cachedCheck.bundleSizeBytes,
      requiresNativeUpdate: cachedCheck.requiresNativeUpdate,
      minNativeVersion: cachedCheck.minNativeVersion,
      errorMessage: cachedCheck.errorMessage || pointer.lastRollbackReason || null,
    };
  };

  const setGithubRepo = (rawRepo: unknown): AppUpdateStatus => {
    const trimmed = String(rawRepo || '').trim();
    if (trimmed && !isValidGithubRepoSlug(trimmed)) {
      throw new UpdateManagerError(
        'Enter a valid GitHub repository in owner/repo format (for example: alex/couchcast).',
        400
      );
    }
    const pointer = readPointer();
    writePointer({
      ...pointer,
      repo: trimmed ? normalizeGithubRepoSlug(trimmed) : '',
    });
    cachedCheck = {
      ...cachedCheck,
      lastCheckedAt: null,
      updateAvailable: false,
      latestVersion: null,
      latestReleaseName: null,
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
          // Check if any releases exist in the repository (e.g. pre-releases or tags without 'latest' tag)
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
            // ignore list error and report specific 404
          }

          if (!release) {
            throw new UpdateManagerError(
              `No GitHub release found for "${repo}". To enable updates, create a Release on GitHub or push your code so GitHub Actions can build the release bundle.`,
              404
            );
          }
        } else {
          throw err;
        }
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

      const runningVersion = getRunningVersion(pointer);
      const updateAvailable = isNewerVersionAvailable(runningVersion, latestVersion);
      const requiresNativeUpdate = !isNativeVersionCompatible(nativeVersion, minNativeVersion);
      const safeReleaseUrl =
        release.html_url && isAllowedUpdateUrl(release.html_url) ? release.html_url : null;

      cachedCheck = {
        lastCheckedAt: new Date().toISOString(),
        updateAvailable,
        latestVersion,
        latestReleaseName: release.name ? String(release.name).slice(0, 120) : `v${latestVersion}`,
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
          : 'Unable to check GitHub Releases right now.';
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

    await checkForUpdates();

    if (!cachedCheck.latestVersion) {
      throw new UpdateManagerError('No release metadata available from GitHub Releases.', 502);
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

  const requestRestart = (): { restarting: boolean; pendingVersion: string | null } => {
    const pointer = readPointer();
    if (runtimeMode !== 'electron' || !options.onRequestRelaunch) {
      return {
        restarting: false,
        pendingVersion: pointer.pendingVersion,
      };
    }
    setTimeout(() => {
      try {
        options.onRequestRelaunch?.();
      } catch (err) {
        logOperationError('updates.relaunch', err);
      }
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
