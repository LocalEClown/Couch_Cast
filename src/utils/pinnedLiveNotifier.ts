import type { StreamChannel } from '../types/twitch';

export const PINNED_LIVE_ALERT_MIN_MS = 5000;
export const PINNED_LIVE_ALERT_BLUR_GRACE_MS = 1800;

export interface PinnedLiveTransitionInput {
  pinnedLogins: ReadonlyArray<string>;
  channelsByLogin: Record<string, StreamChannel | undefined>;
  previousLiveByLogin: Record<string, boolean>;
  initializedLogins: ReadonlyArray<string>;
  activeWatchLogin?: string | null;
}

export interface PinnedLiveTransitionResult {
  nextLiveByLogin: Record<string, boolean>;
  nextInitializedLogins: string[];
  newlyLiveChannels: StreamChannel[];
}

/**
 * Tracks baseline live states for pinned channels without spamming notifications on startup,
 * emitting alerts strictly when a pinned channel transitions from offline -> live.
 */
export function evaluatePinnedLiveTransitions(
  input: PinnedLiveTransitionInput
): PinnedLiveTransitionResult {
  const {
    pinnedLogins,
    channelsByLogin,
    previousLiveByLogin,
    initializedLogins,
    activeWatchLogin,
  } = input;

  const pinnedSet = new Set(pinnedLogins.map((l) => l.trim().toLowerCase()).filter(Boolean));
  const initSet = new Set(
    initializedLogins.map((l) => l.trim().toLowerCase()).filter((l) => pinnedSet.has(l))
  );
  const nextLiveByLogin: Record<string, boolean> = {};
  const newlyLiveChannels: StreamChannel[] = [];
  const watchingClean = activeWatchLogin ? activeWatchLogin.trim().toLowerCase() : null;

  for (const login of pinnedSet) {
    const channel = channelsByLogin[login];
    if (!channel) {
      if (login in previousLiveByLogin) {
        nextLiveByLogin[login] = previousLiveByLogin[login];
      }
      continue;
    }

    const isLiveNow = channel.isLive !== false;
    const wasInitialized = initSet.has(login);
    const wasLiveBefore = previousLiveByLogin[login] === true;

    nextLiveByLogin[login] = isLiveNow;
    initSet.add(login);

    if (wasInitialized && !wasLiveBefore && isLiveNow && login !== watchingClean) {
      newlyLiveChannels.push(channel);
    }
  }

  return {
    nextLiveByLogin,
    nextInitializedLogins: Array.from(initSet),
    newlyLiveChannels,
  };
}

/**
 * Calculates how many milliseconds remain before a pinned-live pill notification may dismiss
 * after appearing (`triggeredAt`) and optionally losing focus (`blurredAt`).
 * While focused (`isFocused === true`), returns `null` so it stays visible indefinitely.
 */
export function computePinnedAlertDismissDelayMs(params: {
  triggeredAt: number;
  now: number;
  isFocused: boolean;
  blurredAt?: number | null;
  minDurationMs?: number;
  blurGraceMs?: number;
}): number | null {
  const {
    triggeredAt,
    now,
    isFocused,
    blurredAt = null,
    minDurationMs = PINNED_LIVE_ALERT_MIN_MS,
    blurGraceMs = PINNED_LIVE_ALERT_BLUR_GRACE_MS,
  } = params;

  if (isFocused) {
    return null;
  }

  const minRemaining = Math.max(0, triggeredAt + minDurationMs - now);
  if (blurredAt === null) {
    return minRemaining;
  }

  const blurRemaining = Math.max(0, blurredAt + blurGraceMs - now);
  return Math.max(minRemaining, blurRemaining);
}
