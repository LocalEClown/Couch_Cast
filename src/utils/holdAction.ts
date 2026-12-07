/**
 * Utilities for hold-to-confirm user interactions (e.g., hold for 1 second to unfollow).
 */

export interface HoldProgressResult {
  progressPercent: number;
  isComplete: boolean;
  remainingMs: number;
}

/**
 * Calculates current progress percentage and completion status for a hold gesture.
 * @param elapsedMs Milliseconds elapsed since the hold began
 * @param requiredMs Milliseconds required for hold completion (defaults to 1000ms)
 */
export function computeHoldProgress(
  elapsedMs: number,
  requiredMs = 1000
): HoldProgressResult {
  const target = Math.max(1, requiredMs);
  if (elapsedMs <= 0) {
    return {
      progressPercent: 0,
      isComplete: false,
      remainingMs: target,
    };
  }

  if (elapsedMs >= target) {
    return {
      progressPercent: 100,
      isComplete: true,
      remainingMs: 0,
    };
  }

  const rawPercent = (elapsedMs / target) * 100;
  return {
    progressPercent: Math.min(100, Math.max(0, Math.round(rawPercent))),
    isComplete: false,
    remainingMs: Math.max(0, target - elapsedMs),
  };
}
