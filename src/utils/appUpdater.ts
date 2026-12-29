import crypto from 'node:crypto';
import path from 'node:path';

export const DEFAULT_COUCHCAST_GITHUB_REPO = 'LocalEClown/Couch_Cast';

export const ALLOWED_GITHUB_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'raw.githubusercontent.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export const BUNDLE_ARCHIVE_ASSET_NAMES = [
  'couchcast-bundle.tar.gz',
  'couchcast-update.tar.gz',
] as const;

export const BUNDLE_CHECKSUM_ASSET_NAMES = [
  'couchcast-bundle.sha256',
  'couchcast-update.sha256',
] as const;

export const BUNDLE_MANIFEST_ASSET_NAMES = [
  'couchcast-bundle.json',
  'couchcast-update.json',
] as const;

const REPO_SLUG_RE = /^[a-zA-Z0-9_.-]{1,100}\/[a-zA-Z0-9_.-]{1,100}$/;
const SHA256_RE = /\b([a-f0-9]{64})\b/i;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

export interface BundleManifest {
  version: string;
  minNativeVersion?: string;
  builtAt?: string;
  sha256?: string;
  sizeBytes?: number;
}

export interface UpdatePointerState {
  activeVersion: string | null;
  pendingVersion: string | null;
  previousVersion: string | null;
  bootAttempts: number;
  repo: string;
  lastRollbackReason?: string | null;
  activeCommitSha?: string | null;
  pendingCommitSha?: string | null;
}

export interface GitHubReleaseAssetLike {
  name?: string;
  url?: string;
  browser_download_url?: string;
  size?: number;
}

export interface GitHubReleaseLike {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAssetLike[];
}

export interface ParsedTarFileEntry {
  name: string;
  mode: number;
  data: Uint8Array;
}

export const DEFAULT_UPDATE_POINTER: UpdatePointerState = {
  activeVersion: null,
  pendingVersion: null,
  previousVersion: null,
  bootAttempts: 0,
  repo: '',
  lastRollbackReason: null,
  activeCommitSha: null,
  pendingCommitSha: null,
};

export function normalizeGithubRepoSlug(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (!REPO_SLUG_RE.test(trimmed)) return '';
  if (trimmed.includes('..')) return '';
  return trimmed;
}

export function isValidGithubRepoSlug(raw: unknown): boolean {
  return Boolean(normalizeGithubRepoSlug(raw));
}

export function isAllowedUpdateUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function parseSemver(raw: unknown): ParsedSemver | null {
  const clean = String(raw || '')
    .trim()
    .replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(clean);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || '',
  };
}

export function normalizeVersionTag(raw: unknown): string {
  const parsed = parseSemver(raw);
  if (!parsed) return String(raw || '').trim().replace(/^v/i, '');
  const base = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  return parsed.prerelease ? `${base}-${parsed.prerelease}` : base;
}

export function compareSemver(aRaw: unknown, bRaw: unknown): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) {
    return String(aRaw || '').localeCompare(String(bRaw || ''));
  }
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  if (!a.prerelease && !b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease);
}

export function isNewerVersionAvailable(currentRaw: unknown, candidateRaw: unknown): boolean {
  const cur = parseSemver(currentRaw);
  const cand = parseSemver(candidateRaw);
  if (!cur || !cand) return false;
  return compareSemver(candidateRaw, currentRaw) > 0;
}

export function isNewerCommitAvailable(params: {
  currentCommitSha?: string | null;
  remoteCommitSha?: string | null;
  currentVersion: string;
  remoteVersion?: string | null;
  localTimestampMs?: number | null;
  remoteCommitDate?: string | null;
}): boolean {
  const remoteSha = (params.remoteCommitSha || '').trim().toLowerCase();
  const currentSha = (params.currentCommitSha || '').trim().toLowerCase();
  if (params.remoteVersion && isNewerVersionAvailable(params.currentVersion, params.remoteVersion)) {
    return true;
  }
  if (remoteSha && currentSha) {
    return remoteSha !== currentSha;
  }
  if (params.remoteCommitDate && params.localTimestampMs) {
    const remoteMs = Date.parse(params.remoteCommitDate);
    if (Number.isFinite(remoteMs) && remoteMs > params.localTimestampMs + 60_000) {
      return true;
    }
  }
  return false;
}

export function isNativeVersionCompatible(
  currentNativeRaw: unknown,
  minNativeRaw?: unknown
): boolean {
  if (!minNativeRaw || !String(minNativeRaw).trim()) return true;
  const cur = parseSemver(currentNativeRaw);
  const req = parseSemver(minNativeRaw);
  if (!cur || !req) return true;
  return compareSemver(currentNativeRaw, minNativeRaw) >= 0;
}

export function selectReleaseBundleAssets(release: GitHubReleaseLike): {
  bundleAsset: GitHubReleaseAssetLike | null;
  checksumAsset: GitHubReleaseAssetLike | null;
  manifestAsset: GitHubReleaseAssetLike | null;
} {
  const assets = Array.isArray(release.assets) ? release.assets : [];

  const findAllowedAsset = (names: ReadonlyArray<string>) =>
    assets.find((asset) => {
      const name = String(asset.name || '').trim();
      const browserUrl = String(asset.browser_download_url || '').trim();
      const apiUrl = String(asset.url || '').trim();
      return (
        names.includes(name) &&
        (isAllowedUpdateUrl(browserUrl) || isAllowedUpdateUrl(apiUrl))
      );
    }) ?? null;

  return {
    bundleAsset: findAllowedAsset(BUNDLE_ARCHIVE_ASSET_NAMES),
    checksumAsset: findAllowedAsset(BUNDLE_CHECKSUM_ASSET_NAMES),
    manifestAsset: findAllowedAsset(BUNDLE_MANIFEST_ASSET_NAMES),
  };
}

/**
 * Private GitHub repository release assets must be downloaded via the REST API asset URL
 * (`asset.url` with `Accept: application/octet-stream`), whereas public repos use `browser_download_url`.
 */
export function resolveAssetDownloadTarget(
  asset: GitHubReleaseAssetLike | null | undefined,
  hasGithubToken: boolean
): string | null {
  if (!asset) return null;
  const apiUrl = String(asset.url || '').trim();
  const browserUrl = String(asset.browser_download_url || '').trim();
  if (hasGithubToken && apiUrl && isAllowedUpdateUrl(apiUrl)) {
    return apiUrl;
  }
  if (browserUrl && isAllowedUpdateUrl(browserUrl)) {
    return browserUrl;
  }
  if (apiUrl && isAllowedUpdateUrl(apiUrl)) {
    return apiUrl;
  }
  return null;
}

export function buildDirectLatestReleaseUrls(repoSlug: string): {
  manifestUrl: string;
  bundleUrl: string;
  checksumUrl: string;
  releaseUrl: string;
} | null {
  const normalized = normalizeGithubRepoSlug(repoSlug);
  if (!normalized) return null;
  const base = `https://github.com/${normalized}/releases/latest/download`;
  return {
    manifestUrl: `${base}/couchcast-bundle.json`,
    bundleUrl: `${base}/couchcast-bundle.tar.gz`,
    checksumUrl: `${base}/couchcast-bundle.sha256`,
    releaseUrl: `https://github.com/${normalized}/releases/latest`,
  };
}

/**
 * Only attach the GitHub Bearer token to api.github.com.
 * Redirects to pre-signed asset CDN URLs (objects.githubusercontent.com) must NOT carry Authorization.
 */
export function shouldSendGithubAuthForUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'api.github.com';
  } catch {
    return false;
  }
}

export function extractSha256FromText(raw: string): string | null {
  const match = SHA256_RE.exec(String(raw || ''));
  return match ? match[1].toLowerCase() : null;
}

export function computeSha256Hex(buffer: Uint8Array): string {
  return crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
}

export function verifySha256Hex(buffer: Uint8Array, expectedSha256: string): boolean {
  const cleanExpected = extractSha256FromText(expectedSha256);
  if (!cleanExpected) return false;
  const actual = computeSha256Hex(buffer);
  const expectedBuf = Buffer.from(cleanExpected, 'hex');
  const actualBuf = Buffer.from(actual, 'hex');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function readTarString(buf: Uint8Array, offset: number, len: number): string {
  let end = offset;
  const max = Math.min(buf.length, offset + len);
  while (end < max && buf[end] !== 0) {
    end += 1;
  }
  return Buffer.from(buf.subarray(offset, end)).toString('utf8');
}

function readTarOctal(buf: Uint8Array, offset: number, len: number): number {
  const raw = readTarString(buf, offset, len).trim();
  if (!raw) return 0;
  const parsed = parseInt(raw, 8);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isZeroBlock(buf: Uint8Array, offset: number): boolean {
  for (let i = 0; i < 512; i += 1) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

function verifyTarHeaderChecksum(buf: Uint8Array, offset: number): boolean {
  const recorded = readTarOctal(buf, offset + 148, 8);
  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += i >= 148 && i < 156 ? 0x20 : buf[offset + i];
  }
  return sum === recorded;
}

const ALLOWED_BUNDLE_ENTRY_ROOTS = new Set(['dist', 'flatpak', 'api-server.cjs', 'manifest.json']);

export function sanitizeTarEntryPath(rawPath: string): string {
  const trimmed = String(rawPath || '').replace(/^\.\//, '');
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\')) {
    throw new Error(`Invalid archive entry path: ${rawPath}`);
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) {
    throw new Error(`Absolute archive path rejected: ${rawPath}`);
  }
  const normalized = path.posix.normalize(trimmed).replace(/\/+$/, '');
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new Error(`Path traversal rejected: ${rawPath}`);
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.' || seg === '')) {
    throw new Error(`Unsafe archive segment rejected: ${rawPath}`);
  }
  if (!ALLOWED_BUNDLE_ENTRY_ROOTS.has(segments[0])) {
    throw new Error(`Unexpected entry outside update bundle payload: ${normalized}`);
  }
  return normalized;
}

export function parseAndValidateTarArchive(
  tarBytes: Uint8Array,
  options?: { maxFiles?: number; maxTotalBytes?: number }
): ParsedTarFileEntry[] {
  const maxFiles = options?.maxFiles ?? 2500;
  const maxTotalBytes = options?.maxTotalBytes ?? 64 * 1024 * 1024;
  const entries: ParsedTarFileEntry[] = [];
  let offset = 0;
  let totalDataBytes = 0;
  let pendingLongName: string | null = null;

  while (offset + 512 <= tarBytes.length) {
    if (isZeroBlock(tarBytes, offset)) {
      break;
    }

    if (!verifyTarHeaderChecksum(tarBytes, offset)) {
      throw new Error('Corrupt tar archive header checksum.');
    }

    const namePart = readTarString(tarBytes, offset, 100);
    const prefixPart = readTarString(tarBytes, offset + 345, 155);
    const mode = readTarOctal(tarBytes, offset + 100, 8) || 0o644;
    const size = readTarOctal(tarBytes, offset + 124, 12);
    const typeFlag = String.fromCharCode(tarBytes[offset + 156] || 0x30);

    if (size < 0 || offset + 512 + size > tarBytes.length) {
      throw new Error('Truncated tar archive entry.');
    }

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    const paddedBlocks = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedBlocks;

    // GNU tar longname metadata block
    if (typeFlag === 'L') {
      pendingLongName = Buffer.from(tarBytes.subarray(dataStart, dataEnd))
        .toString('utf8')
        .replace(/\0+$/, '');
      continue;
    }

    // PAX extended headers ('x' / 'g')
    if (typeFlag === 'x' || typeFlag === 'g') {
      continue;
    }

    const combinedName = pendingLongName ?? (prefixPart ? `${prefixPart}/${namePart}` : namePart);
    pendingLongName = null;

    // Reject symlinks ('2'), hard links ('1'), FIFO/device nodes ('3','4','6')
    if (typeFlag === '1' || typeFlag === '2' || typeFlag === '3' || typeFlag === '4' || typeFlag === '6') {
      throw new Error(`Unsafe tar entry type '${typeFlag}' rejected: ${combinedName}`);
    }

    // Ignore plain directory entries ('5'), validate path first
    if (typeFlag === '5') {
      const cleanDir = combinedName.replace(/^\.\//, '').replace(/\/+$/, '');
      if (cleanDir && cleanDir !== '.') {
        sanitizeTarEntryPath(cleanDir);
      }
      continue;
    }

    // Regular file ('0' or '\0')
    const safeName = sanitizeTarEntryPath(combinedName);
    totalDataBytes += size;
    if (entries.length >= maxFiles || totalDataBytes > maxTotalBytes) {
      throw new Error('Update archive exceeds maximum permitted file count or payload size.');
    }

    entries.push({
      name: safeName,
      mode: mode & 0o777,
      data: tarBytes.slice(dataStart, dataEnd),
    });
  }

  return entries;
}

export function normalizeUpdatePointerState(raw: unknown): UpdatePointerState {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_UPDATE_POINTER };
  }
  const rec = raw as Record<string, unknown>;
  const cleanVer = (val: unknown): string | null => {
    const str = typeof val === 'string' ? normalizeVersionTag(val) : '';
    return parseSemver(str) ? str : null;
  };
  const cleanSha = (val: unknown): string | null => {
    const str = typeof val === 'string' ? val.trim().toLowerCase() : '';
    return /^[a-f0-9]{7,40}$/.test(str) ? str : null;
  };
  return {
    activeVersion: cleanVer(rec.activeVersion),
    pendingVersion: cleanVer(rec.pendingVersion),
    previousVersion: cleanVer(rec.previousVersion),
    bootAttempts:
      typeof rec.bootAttempts === 'number' && Number.isFinite(rec.bootAttempts) && rec.bootAttempts > 0
        ? Math.floor(rec.bootAttempts)
        : 0,
    repo: normalizeGithubRepoSlug(rec.repo),
    lastRollbackReason:
      typeof rec.lastRollbackReason === 'string' ? rec.lastRollbackReason.slice(0, 200) : null,
    activeCommitSha: cleanSha(rec.activeCommitSha),
    pendingCommitSha: cleanSha(rec.pendingCommitSha),
  };
}

/**
 * Computes the next boot pointer transition matching flatpak/electron-main.mjs startup logic:
 * - Promotes pendingVersion -> activeVersion (saving old activeVersion as previousVersion).
 * - Automatically rolls back if bootAttempts >= 2 for the active override.
 */
export function resolveBootPointerTransition(
  current: UpdatePointerState,
  versionExists: (version: string) => boolean
): {
  nextState: UpdatePointerState;
  selectedVersion: string | null;
  rolledBackFrom: string | null;
} {
  let state: UpdatePointerState = { ...current };
  let rolledBackFrom: string | null = null;

  if (state.pendingVersion && versionExists(state.pendingVersion)) {
    state = {
      ...state,
      previousVersion:
        state.activeVersion && state.activeVersion !== state.pendingVersion
          ? state.activeVersion
          : state.previousVersion,
      activeVersion: state.pendingVersion,
      pendingVersion: null,
      bootAttempts: 0,
      lastRollbackReason: null,
    };
  }

  if (state.activeVersion) {
    if (!versionExists(state.activeVersion) || state.bootAttempts >= 2) {
      rolledBackFrom = state.activeVersion;
      const fallback =
        state.previousVersion &&
        state.previousVersion !== state.activeVersion &&
        versionExists(state.previousVersion)
          ? state.previousVersion
          : null;
      state = {
        ...state,
        activeVersion: fallback,
        previousVersion: null,
        pendingVersion: null,
        bootAttempts: 0,
        lastRollbackReason: `Rolled back broken bundle v${rolledBackFrom}`,
      };
    }
  }

  if (state.activeVersion) {
    state = {
      ...state,
      bootAttempts: state.bootAttempts + 1,
    };
  }

  return {
    nextState: state,
    selectedVersion: state.activeVersion,
    rolledBackFrom,
  };
}

/**
 * Strips one-shot maintenance flags and ephemeral AppImage FUSE mount paths
 * (such as `/tmp/.mount_CouchC.../usr/lib/couchcast/resources/app`) from
 * `process.argv.slice(1)` before relaunching `process.env.APPIMAGE`.
 */
export function sanitizeAppImageRelaunchArgs(
  argv: ReadonlyArray<string>,
  options?: { appDir?: string | null; builtinDir?: string | null }
): string[] {
  const appDir = options?.appDir ? path.resolve(options.appDir) : null;
  const builtinDir = options?.builtinDir ? path.resolve(options.builtinDir) : null;

  return argv.slice(1).filter((arg) => {
    if (!arg) return false;
    if (arg === '--reset-data' || arg === '--uninstall-cleanup' || arg === '--update-relaunch') {
      return false;
    }
    if (arg.startsWith('/tmp/.mount_')) return false;
    if (builtinDir && (arg === builtinDir || arg.startsWith(builtinDir + path.sep))) {
      return false;
    }
    if (appDir && (arg === appDir || arg.startsWith(appDir + path.sep))) {
      return false;
    }
    return true;
  });
}

/**
 * Strips ephemeral AppImage FUSE mount variables (`APPDIR`, `ARGV0`, `OWD`) so a
 * freshly spawned AppImage mounts its own clean filesystem instead of inheriting
 * the exiting process's mount point.
 */
export function buildCleanAppImageSpawnEnv(
  sourceEnv: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...sourceEnv };
  delete next.APPDIR;
  delete next.ARGV0;
  delete next.OWD;
  return next;
}
