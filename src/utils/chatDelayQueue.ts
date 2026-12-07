export const MIN_CHAT_DELAY_SEC = 0;
export const MAX_CHAT_DELAY_SEC = 30;
export const CHAT_DELAY_STEP_SEC = 0.5;

export interface PendingChatEntry<T> {
  item: T;
  receivedAtMs: number;
}

/**
 * Clamps chat sync delay to 0–30 seconds in 0.5-second increments.
 */
export function clampChatDelaySeconds(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const clamped = Math.max(MIN_CHAT_DELAY_SEC, Math.min(MAX_CHAT_DELAY_SEC, num));
  return Math.round(clamped * 2) / 2;
}

export function formatChatDelayLabel(seconds: number): string {
  const clean = clampChatDelaySeconds(seconds);
  if (clean === 0) return '0s (Live)';
  return `+${Number.isInteger(clean) ? clean.toFixed(0) : clean.toFixed(1)}s`;
}

/**
 * Splits a pending chat delay queue into messages due for immediate display
 * and messages still waiting for their delay window to elapse.
 */
export function partitionDueChatEntries<T>(
  queue: ReadonlyArray<PendingChatEntry<T>>,
  nowMs: number,
  delaySeconds: number
): {
  due: T[];
  remaining: PendingChatEntry<T>[];
  nextWaitMs: number | null;
} {
  const delayMs = clampChatDelaySeconds(delaySeconds) * 1000;
  if (delayMs <= 0) {
    return {
      due: queue.map((entry) => entry.item),
      remaining: [],
      nextWaitMs: null,
    };
  }

  const due: T[] = [];
  const remaining: PendingChatEntry<T>[] = [];
  let earliestReleaseMs = Number.POSITIVE_INFINITY;

  for (const entry of queue) {
    const releaseAt = entry.receivedAtMs + delayMs;
    if (releaseAt <= nowMs) {
      due.push(entry.item);
    } else {
      remaining.push(entry);
      if (releaseAt < earliestReleaseMs) {
        earliestReleaseMs = releaseAt;
      }
    }
  }

  const nextWaitMs =
    remaining.length > 0 ? Math.max(16, Math.ceil(earliestReleaseMs - nowMs)) : null;

  return { due, remaining, nextWaitMs };
}
