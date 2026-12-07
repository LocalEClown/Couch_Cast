import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CURATED_CHANNELS } from '../data/channels';
import {
  computePinnedAlertDismissDelayMs,
  evaluatePinnedLiveTransitions,
  PINNED_LIVE_ALERT_BLUR_GRACE_MS,
  PINNED_LIVE_ALERT_MIN_MS,
} from './pinnedLiveNotifier';

describe('evaluatePinnedLiveTransitions', () => {
  it('suppresses notifications on initial baseline and triggers only on offline -> live transition', () => {
    const baseChan = CURATED_CHANNELS[0];
    const offlineChan = { ...baseChan, isLive: false };
    const liveChan = { ...baseChan, isLive: true };

    // First poll: already live channel initializes silently
    const step1 = evaluatePinnedLiveTransitions({
      pinnedLogins: [baseChan.login],
      channelsByLogin: { [baseChan.login]: offlineChan },
      previousLiveByLogin: {},
      initializedLogins: [],
    });
    assert.equal(step1.newlyLiveChannels.length, 0);
    assert.deepEqual(step1.nextInitializedLogins, [baseChan.login]);

    // Second poll: transitions offline -> live -> triggers notification!
    const step2 = evaluatePinnedLiveTransitions({
      pinnedLogins: [baseChan.login],
      channelsByLogin: { [baseChan.login]: liveChan },
      previousLiveByLogin: step1.nextLiveByLogin,
      initializedLogins: step1.nextInitializedLogins,
    });
    assert.equal(step2.newlyLiveChannels.length, 1);
    assert.equal(step2.newlyLiveChannels[0].login, baseChan.login);

    // Third poll: stays live -> does not re-notify
    const step3 = evaluatePinnedLiveTransitions({
      pinnedLogins: [baseChan.login],
      channelsByLogin: { [baseChan.login]: liveChan },
      previousLiveByLogin: step2.nextLiveByLogin,
      initializedLogins: step2.nextInitializedLogins,
    });
    assert.equal(step3.newlyLiveChannels.length, 0);
  });

  it('does not notify when user is already watching the pinned channel', () => {
    const baseChan = CURATED_CHANNELS[0];
    const res = evaluatePinnedLiveTransitions({
      pinnedLogins: [baseChan.login],
      channelsByLogin: { [baseChan.login]: { ...baseChan, isLive: true } },
      previousLiveByLogin: { [baseChan.login]: false },
      initializedLogins: [baseChan.login],
      activeWatchLogin: baseChan.login,
    });
    assert.equal(res.newlyLiveChannels.length, 0);
  });
});

describe('computePinnedAlertDismissDelayMs', () => {
  it('guarantees at least 5 seconds visible and pauses indefinitely while focused/selected', () => {
    const t0 = 10_000;
    assert.equal(
      computePinnedAlertDismissDelayMs({ triggeredAt: t0, now: t0 + 1200, isFocused: false }),
      PINNED_LIVE_ALERT_MIN_MS - 1200
    );

    // While selected/focused, never dismisses
    assert.equal(
      computePinnedAlertDismissDelayMs({ triggeredAt: t0, now: t0 + 25_000, isFocused: true }),
      null
    );

    // After blur past initial 5s window, keeps brief blur grace window
    assert.equal(
      computePinnedAlertDismissDelayMs({
        triggeredAt: t0,
        now: t0 + 8000,
        isFocused: false,
        blurredAt: t0 + 8000,
      }),
      PINNED_LIVE_ALERT_BLUR_GRACE_MS
    );
  });
});
