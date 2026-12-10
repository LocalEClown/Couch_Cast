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
