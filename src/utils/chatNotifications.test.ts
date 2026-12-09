import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage, ChatTopEvent } from '../types/twitch';
import {
  applyDurationToAllNotificationRules,
  clampNotificationDurationSeconds,
  computeTopEventExpiresAt,
  createInChatEventMessage,
  formatNotificationDurationLabel,
  getDefaultChatNotificationSettings,
  sanitizeChatNotificationSettings,
  shouldShowMessageInChat,
  shouldShowTopEventBanner,
  stepNotificationDuration,
  updateNotificationRule,
} from './chatNotifications';

function makeMessage(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'msg-1',
    username: 'viewer',
    color: '#93C5FD',
    badges: [],
    rawText: 'hello',
    tokens: [{ type: 'text', value: 'hello' }],
    timestamp: '12:00',
    source: 'irc',
    ...overrides,
  };
}

describe('chatNotifications settings & sanitization', () => {
  it('provides clean defaults with polls and predictions enabled in both top banner and chat feed', () => {
    const defaults = getDefaultChatNotificationSettings();
    assert.equal(defaults.rules.mention.durationSeconds, 10);
    assert.equal(defaults.rules.poll.showTopBanner, true);
    assert.equal(defaults.rules.poll.showInChat, true);
    assert.equal(defaults.rules.poll.durationSeconds, 15);
    assert.equal(defaults.rules.prediction.showTopBanner, true);
    assert.equal(defaults.rules.prediction.showInChat, true);
    assert.equal(defaults.rules.prediction.durationSeconds, 90);
    assert.equal(defaults.rules['gift-sub'].durationSeconds, 15);
    assert.equal(defaults.rules.sub.durationSeconds, 10);
    assert.equal(defaults.rules.cheer.durationSeconds, 15);
    assert.equal(defaults.rules['hype-train'].durationSeconds, 15);
    assert.equal(defaults.rules.raid.durationSeconds, 10);
    assert.equal(defaults.rules.announcement.durationSeconds, 90);
    assert.equal(defaults.rules.pinned.durationSeconds, 0);
  });

  it('sanitizes corrupt or out-of-range duration and toggle inputs safely', () => {
    const sanitized = sanitizeChatNotificationSettings({
      rules: {
        poll: { showTopBanner: false, durationSeconds: 999, showInChat: true },
        'gift-sub': { showTopBanner: 'invalid', durationSeconds: 1, showInChat: false },
        mention: { showTopBanner: true, durationSeconds: 0, showInChat: true },
      },
    });
    assert.equal(sanitized.rules.poll.showTopBanner, false);
    assert.equal(sanitized.rules.poll.durationSeconds, 180);
    assert.equal(sanitized.rules['gift-sub'].showTopBanner, true);
    assert.equal(sanitized.rules['gift-sub'].durationSeconds, 3);
    assert.equal(sanitized.rules['gift-sub'].showInChat, false);
    assert.equal(sanitized.rules.mention.durationSeconds, 0);
  });

  it('formats durations and steps cleanly across preset durations and Until closed (0)', () => {
    assert.equal(formatNotificationDurationLabel(0), 'Until closed');
    assert.equal(formatNotificationDurationLabel(15), '15s');
    assert.equal(formatNotificationDurationLabel(60), '1m');
    assert.equal(formatNotificationDurationLabel(120), '2m');
    assert.equal(clampNotificationDurationSeconds(-5), 0);

    assert.equal(stepNotificationDuration(15, 1), 20);
    assert.equal(stepNotificationDuration(15, -1), 12);
    assert.equal(stepNotificationDuration(120, 1), 0);
    assert.equal(stepNotificationDuration(0, -1), 120);
  });

  it('applies duration across all rules without resetting visibility toggles', () => {
    let settings = updateNotificationRule(undefined, 'poll', { showInChat: false });
    settings = applyDurationToAllNotificationRules(settings, 20);
    assert.equal(settings.rules.poll.durationSeconds, 20);
    assert.equal(settings.rules.poll.showInChat, false);
    assert.equal(settings.rules.cheer.durationSeconds, 20);
  });
});

describe('chatNotifications filtering & expiry behavior', () => {
  it('filters in-chat notifications independently of top-banner visibility', () => {
    let settings = getDefaultChatNotificationSettings();
    const pollMsg = createInChatEventMessage(
      {
        id: 'poll-1',
        kind: 'poll',
        title: 'Next map?',
        subtitle: '100 votes',
        pollChoices: [
          { id: 'c1', title: 'Dust2', votes: 60 },
          { id: 'c2', title: 'Mirage', votes: 40 },
        ],
        createdAt: 1000,
      },
      '20:15'
    )!;
    const betMsg = createInChatEventMessage(
      {
        id: 'pred-1',
        kind: 'prediction',
        title: 'Win this match?',
        subtitle: '12,000 pts',
        pollChoices: [
          { id: 'o1', title: 'Yes', votes: 10, points: 8000, color: 'BLUE' },
          { id: 'o2', title: 'No', votes: 5, points: 4000, color: 'PINK' },
        ],
        createdAt: 1000,
      },
      '20:16'
    )!;

    assert.ok(pollMsg);
    assert.ok(betMsg);
    assert.equal(shouldShowMessageInChat(pollMsg, settings), true);
    assert.equal(shouldShowMessageInChat(betMsg, settings), true);

    // Hide polls from top banner only -> still shows in chat!
    settings = updateNotificationRule(settings, 'poll', { showTopBanner: false });
    assert.equal(
      shouldShowTopEventBanner({ id: 'poll-1', kind: 'poll', title: 'Next map?', createdAt: 1000 }, settings),
      false
    );
    assert.equal(shouldShowMessageInChat(pollMsg, settings), true);

    // Remove polls and bets completely from chat
    settings = updateNotificationRule(settings, 'poll', { showInChat: false });
    settings = updateNotificationRule(settings, 'prediction', { showInChat: false });
    assert.equal(shouldShowMessageInChat(pollMsg, settings), false);
    assert.equal(shouldShowMessageInChat(betMsg, settings), false);

    // Remove gift subs, cheers, raids, mentions from chat independently
    settings = updateNotificationRule(settings, 'gift-sub', { showInChat: false });
    settings = updateNotificationRule(settings, 'mention', { showInChat: false });
    assert.equal(shouldShowMessageInChat(makeMessage({ kind: 'gift-sub' }), settings), false);
    assert.equal(shouldShowMessageInChat(makeMessage({ isMention: true }), settings), false);
    assert.equal(shouldShowMessageInChat(makeMessage({ kind: 'sub' }), settings), true);
    assert.equal(shouldShowMessageInChat(makeMessage({ kind: 'normal' }), settings), true);
  });

  it('computes custom top-banner expiry timestamps from configured durations', () => {
    const evt: ChatTopEvent = {
      id: 'sub-1',
      kind: 'sub',
      title: 'Alice subscribed!',
      createdAt: 10_000,
      expiresAt: 22_000,
    };

    const timed = updateNotificationRule(undefined, 'sub', { durationSeconds: 30 });
    assert.equal(computeTopEventExpiresAt(evt, timed), 40_000);

    const persistent = updateNotificationRule(undefined, 'sub', { durationSeconds: 0 });
    assert.equal(computeTopEventExpiresAt(evt, persistent), undefined);
  });
});
