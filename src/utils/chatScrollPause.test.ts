import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHAT_PAUSE_THRESHOLD_PX,
  CHAT_RESUME_THRESHOLD_PX,
  computeDistanceFromBottom,
  evaluateChatScroll,
} from './chatScrollPause';

describe('chatScrollPause', () => {
  it('computes non-negative distance from bottom', () => {
    assert.equal(computeDistanceFromBottom(2000, 1500, 500), 0);
    assert.equal(computeDistanceFromBottom(2000, 1200, 500), 300);
    assert.equal(computeDistanceFromBottom(300, 0, 500), 0);
  });

  it('never pauses on MAX_MESSAGES trim or OSD height shrink without user scroll intent', () => {
    // Simulates OSD appearing (clientHeight shrinking by 80px) or top messages trimming
    const decision = evaluateChatScroll({
      scrollHeight: 2400,
      scrollTop: 1820,
      clientHeight: 500, // distance = 80 > 56
      isCurrentlyPaused: false,
      hasUserScrollIntent: false,
    });

    assert.equal(decision.distanceFromBottom, 80);
    assert.equal(decision.nextPaused, false);
    assert.equal(decision.shouldPinToBottom, true);
    assert.equal(decision.resetUnread, false);
  });

  it('pauses only when genuine user scroll-up intent crosses the threshold', () => {
    const smallScroll = evaluateChatScroll({
      scrollHeight: 2400,
      scrollTop: 1860,
      clientHeight: 500, // distance = 40 <= 56
      isCurrentlyPaused: false,
      hasUserScrollIntent: true,
    });
    assert.equal(smallScroll.nextPaused, false);
    assert.equal(smallScroll.shouldPinToBottom, false);

    const pausedScroll = evaluateChatScroll({
      scrollHeight: 2400,
      scrollTop: 1780,
      clientHeight: 500, // distance = 120 > 56
      isCurrentlyPaused: false,
      hasUserScrollIntent: true,
    });
    assert.equal(pausedScroll.distanceFromBottom, 120);
    assert.equal(pausedScroll.nextPaused, true);
    assert.equal(pausedScroll.shouldPinToBottom, false);
  });

  it('stays paused until user scrolls back within the bottom resume threshold', () => {
    const stillReading = evaluateChatScroll({
      scrollHeight: 2400,
      scrollTop: 1860,
      clientHeight: 500, // distance = 40 > 24
      isCurrentlyPaused: true,
      hasUserScrollIntent: false,
    });
    assert.equal(stillReading.nextPaused, true);
    assert.equal(stillReading.resetUnread, false);

    const atBottom = evaluateChatScroll({
      scrollHeight: 2400,
      scrollTop: 2400 - 500 - CHAT_RESUME_THRESHOLD_PX,
      clientHeight: 500,
      isCurrentlyPaused: true,
      hasUserScrollIntent: false,
    });
    assert.equal(atBottom.nextPaused, false);
    assert.equal(atBottom.resetUnread, true);
  });

  it('respects exact pause threshold boundary', () => {
    const atBoundary = evaluateChatScroll({
      scrollHeight: 2000,
      scrollTop: 2000 - 500 - CHAT_PAUSE_THRESHOLD_PX,
      clientHeight: 500,
      isCurrentlyPaused: false,
      hasUserScrollIntent: true,
    });
    assert.equal(atBoundary.nextPaused, false);
  });
});
