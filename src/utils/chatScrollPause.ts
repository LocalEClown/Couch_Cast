export const CHAT_PAUSE_THRESHOLD_PX = 56;
export const CHAT_RESUME_THRESHOLD_PX = 24;
export const USER_SCROLL_INTENT_WINDOW_MS = 750;

export interface ChatScrollStateInput {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
  isCurrentlyPaused: boolean;
  hasUserScrollIntent: boolean;
}

export interface ChatScrollDecision {
  distanceFromBottom: number;
  nextPaused: boolean;
  shouldPinToBottom: boolean;
  resetUnread: boolean;
}

export function computeDistanceFromBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number
): number {
  return Math.max(0, scrollHeight - scrollTop - clientHeight);
}

export function evaluateChatScroll({
  scrollHeight,
  scrollTop,
  clientHeight,
  isCurrentlyPaused,
  hasUserScrollIntent,
}: ChatScrollStateInput): ChatScrollDecision {
  const distanceFromBottom = computeDistanceFromBottom(scrollHeight, scrollTop, clientHeight);

  if (isCurrentlyPaused) {
    if (distanceFromBottom <= CHAT_RESUME_THRESHOLD_PX) {
      return {
        distanceFromBottom,
        nextPaused: false,
        shouldPinToBottom: false,
        resetUnread: true,
      };
    }
    return {
      distanceFromBottom,
      nextPaused: true,
      shouldPinToBottom: false,
      resetUnread: false,
    };
  }

  if (hasUserScrollIntent && distanceFromBottom > CHAT_PAUSE_THRESHOLD_PX) {
    return {
      distanceFromBottom,
      nextPaused: true,
      shouldPinToBottom: false,
      resetUnread: false,
    };
  }

  if (!hasUserScrollIntent && distanceFromBottom > CHAT_PAUSE_THRESHOLD_PX) {
    return {
      distanceFromBottom,
      nextPaused: false,
      shouldPinToBottom: true,
      resetUnread: false,
    };
  }

  return {
    distanceFromBottom,
    nextPaused: false,
    shouldPinToBottom: false,
    resetUnread: false,
  };
}
