import type { HlsLevelLike } from './bttvParser';

export interface BufferQualityShift {
  direction: 'lowered' | 'raised';
  label: string;
  belowPeak: boolean;
}

/**
 * Formats an HLS level into a compact Twitch-style resolution label (e.g. "1080p60", "1080p30", "720p60", "480p").
 */
export function formatHlsLevelLabel(level: HlsLevelLike | null | undefined): string {
  const height = level?.height ? Math.round(level.height) : 0;
  if (height <= 0) return '';

  const fps = level?.frameRate ? Math.round(level.frameRate) : 0;
  if (fps >= 45) {
    return `${height}p${fps}`;
  }
  if (height >= 1080 && fps > 0) {
    return `${height}p${fps}`;
  }
  return `${height}p`;
}

/**
 * Visual quality rank for comparing resolution tiers without false triggers
 * between same-resolution bitrate variants (e.g. two 1080p60 renditions).
 */
export function getVisualQualityRank(level: HlsLevelLike | null | undefined): number {
  const height = level?.height ? Math.round(level.height) : 0;
  if (height <= 0) return 0;
  const fps = level?.frameRate ? Math.round(level.frameRate) : 30;
  const fpsTier = fps >= 45 ? 60 : 30;
  return height * 100 + fpsTier;
}

/**
 * Finds the highest visual quality rank available in an HLS manifest's video levels.
 */
export function getHighestVideoQualityRank(levels: HlsLevelLike[]): number {
  let highest = 0;
  for (let i = 0; i < levels.length; i += 1) {
    const rank = getVisualQualityRank(levels[i]);
    if (rank > highest) {
      highest = rank;
    }
  }
  return highest;
}

export interface EvaluateBufferQualityShiftInput {
  isAutoMode: boolean;
  isManualSwitch: boolean;
  previousRank: number | null;
  nextLevel: HlsLevelLike | null | undefined;
  maxLevelRank: number;
  currentShift: BufferQualityShift | null;
}

export interface EvaluateBufferQualityShiftResult {
  nextRank: number | null;
  nextShift: BufferQualityShift | null;
}

/**
 * Computes whether ABR / buffer adaptation lowered or raised playback quality
 * in Auto mode. Locked resolutions and manual user selections never show a buffer shift.
 */
export function evaluateBufferQualityShift({
  isAutoMode,
  isManualSwitch,
  previousRank,
  nextLevel,
  maxLevelRank,
  currentShift,
}: EvaluateBufferQualityShiftInput): EvaluateBufferQualityShiftResult {
  const nextRank = getVisualQualityRank(nextLevel);
  if (nextRank <= 0) {
    return {
      nextRank: previousRank,
      nextShift: isAutoMode ? currentShift : null,
    };
  }

  if (!isAutoMode || isManualSwitch) {
    return {
      nextRank,
      nextShift: null,
    };
  }

  const label = formatHlsLevelLabel(nextLevel);
  const effectivePeak = Math.max(maxLevelRank, previousRank ?? 0, nextRank);
  const belowPeak = effectivePeak > 0 && nextRank < effectivePeak;

  if (previousRank === null) {
    if (belowPeak && label) {
      return {
        nextRank,
        nextShift: {
          direction: 'lowered',
          label,
          belowPeak: true,
        },
      };
    }
    return {
      nextRank,
      nextShift: null,
    };
  }

  if (nextRank < previousRank && label) {
    return {
      nextRank,
      nextShift: {
        direction: 'lowered',
        label,
        belowPeak,
      },
    };
  }

  if (nextRank > previousRank && label) {
    return {
      nextRank,
      nextShift: {
        direction: 'raised',
        label,
        belowPeak,
      },
    };
  }

  return {
    nextRank,
    nextShift: currentShift,
  };
}

export type HlsRecoveryAction =
  | 'recover-media'
  | 'swap-audio-and-recover'
  | 'restart-load'
  | 'refresh-manifest'
  | 'fail';

export interface HlsRecoveryInput {
  errorType: 'network' | 'media' | 'other';
  mediaAttempts: number;
  networkAttempts: number;
  autoReconnects: number;
  maxAutoReconnects?: number;
}

/**
 * Decides the next escalating recovery step for fatal HLS.js errors so transient
 * ad/discontinuity media glitches and rotated Twitch variant tokens self-heal
 * instead of immediately closing the stream with a false "Stream offline" screen.
 */
export function decideHlsFatalRecovery({
  errorType,
  mediaAttempts,
  networkAttempts,
  autoReconnects,
  maxAutoReconnects = 3,
}: HlsRecoveryInput): HlsRecoveryAction {
  if (errorType === 'media') {
    if (mediaAttempts === 0) return 'recover-media';
    if (mediaAttempts === 1) return 'swap-audio-and-recover';
    if (autoReconnects < maxAutoReconnects) return 'refresh-manifest';
    return 'fail';
  }

  if (errorType === 'network') {
    if (networkAttempts === 0) return 'restart-load';
    if (autoReconnects < maxAutoReconnects) return 'refresh-manifest';
    return 'fail';
  }

  if (autoReconnects < maxAutoReconnects) {
    return 'refresh-manifest';
  }
  return 'fail';
}

export interface HlsPlaybackModeConfig {
  lowLatencyMode: boolean;
  backBufferLength: number;
  maxBufferLength: number;
  maxMaxBufferLength: number;
  maxBufferHole: number;
  nudgeOffset: number;
  nudgeMaxRetry: number;
  nudgeOnVideoHole: boolean;
  liveSyncDurationCount?: number;
  liveMaxLatencyDurationCount?: number;
  liveSyncOnStallIncrease?: number;
  maxLiveSyncPlaybackRate?: number;
  liveDurationInfinity?: boolean;
  highBufferWatchdogPeriod?: number;
}

/**
 * Builds HLS.js playback timing and buffering settings.
 *
 * Uses segment-relative `liveSyncDurationCount` / `liveMaxLatencyDurationCount`
 * instead of hardcoded seconds so broadcasters with 2s, 3s, or 4s GOPs all keep
 * enough completed buffer to avoid repeating 2-3s stalls, and disables Apple LL-HLS
 * part mode (Twitch Usher serves standard HLSv3 segments, not `#EXT-X-PART`).
 */
export function buildHlsPlayerConfig({
  isVod,
  lowLatencyMode,
}: {
  isVod: boolean;
  lowLatencyMode: boolean;
}): HlsPlaybackModeConfig {
  if (isVod) {
    return {
      lowLatencyMode: false,
      backBufferLength: 30,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      maxBufferHole: 0.5,
      nudgeOffset: 0.1,
      nudgeMaxRetry: 5,
      nudgeOnVideoHole: true,
    };
  }

  if (lowLatencyMode) {
    return {
      lowLatencyMode: false,
      backBufferLength: 16,
      maxBufferLength: 20,
      maxMaxBufferLength: 40,
      liveSyncDurationCount: 2.2,
      liveMaxLatencyDurationCount: 6.5,
      liveSyncOnStallIncrease: 1.5,
      maxLiveSyncPlaybackRate: 1,
      liveDurationInfinity: true,
      highBufferWatchdogPeriod: 2,
      maxBufferHole: 0.5,
      nudgeOffset: 0.1,
      nudgeMaxRetry: 5,
      nudgeOnVideoHole: true,
    };
  }

  return {
    lowLatencyMode: false,
    backBufferLength: 20,
    maxBufferLength: 30,
    maxMaxBufferLength: 60,
    liveSyncDurationCount: 3.5,
    liveMaxLatencyDurationCount: 10,
    liveSyncOnStallIncrease: 1.5,
    maxLiveSyncPlaybackRate: 1,
    liveDurationInfinity: true,
    maxBufferHole: 0.5,
    nudgeOffset: 0.1,
    nudgeMaxRetry: 5,
    nudgeOnVideoHole: true,
  };
}

export interface AdaptiveSyncAdjustment {
  recentStallTimestampsMs: number[];
  adjusted: boolean;
  nextSyncDurationCount: number;
  nextMaxLatencyDurationCount: number;
}

const ADAPTIVE_STALL_WINDOW_MS = 20_000;
const ADAPTIVE_STALL_THRESHOLD = 2;
const ADAPTIVE_SYNC_STEP = 0.8;
const ADAPTIVE_SYNC_CAP = 4.0;

/**
 * When a low-latency live stream stalls repeatedly within a short window (e.g.
 * broadcaster encoder jitter or irregular keyframe intervals), incrementally
 * widens `liveSyncDurationCount` up to a safe cap so playback self-stabilizes.
 */
export function computeNextAdaptiveLowLatencySyncCount({
  currentSyncDurationCount,
  currentMaxLatencyDurationCount,
  stallTimestampsMs,
  nowMs,
}: {
  currentSyncDurationCount: number;
  currentMaxLatencyDurationCount: number;
  stallTimestampsMs: number[];
  nowMs: number;
}): AdaptiveSyncAdjustment {
  const recent = stallTimestampsMs
    .filter((ts) => nowMs - ts <= ADAPTIVE_STALL_WINDOW_MS && ts <= nowMs)
    .concat(nowMs);

  if (recent.length < ADAPTIVE_STALL_THRESHOLD || currentSyncDurationCount >= ADAPTIVE_SYNC_CAP) {
    return {
      recentStallTimestampsMs: recent,
      adjusted: false,
      nextSyncDurationCount: currentSyncDurationCount,
      nextMaxLatencyDurationCount: currentMaxLatencyDurationCount,
    };
  }

  const nextSyncDurationCount = Math.min(
    ADAPTIVE_SYNC_CAP,
    Math.round((currentSyncDurationCount + ADAPTIVE_SYNC_STEP) * 10) / 10
  );
  const nextMaxLatencyDurationCount = Math.max(
    currentMaxLatencyDurationCount,
    Math.round((nextSyncDurationCount + 4.0) * 10) / 10
  );

  return {
    recentStallTimestampsMs: [],
    adjusted: nextSyncDurationCount > currentSyncDurationCount,
    nextSyncDurationCount,
    nextMaxLatencyDurationCount,
  };
}

