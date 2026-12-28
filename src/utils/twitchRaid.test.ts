import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHermesRaidSubscribeFrame,
  parseEventSubRaidNotification,
  parseHermesRaidMessage,
  shouldFollowOutgoingRaid,
} from './twitchRaid.ts';

test('parseEventSubRaidNotification extracts matching outgoing raid target and rejects mismatches/self-raids', () => {
  const valid = parseEventSubRaidNotification(
    {
      metadata: {
        message_type: 'notification',
        subscription_type: 'channel.raid',
      },
      payload: {
        event: {
          from_broadcaster_user_login: 'summit1g',
          to_broadcaster_user_id: '12345',
          to_broadcaster_user_login: 'LIRIK',
          to_broadcaster_user_name: 'LIRIK',
          viewer_count: 14200,
        },
      },
    },
    'summit1g',
    5000
  );

  assert.deepEqual(valid, {
    fromLogin: 'summit1g',
    toLogin: 'lirik',
    toDisplayName: 'LIRIK',
    toUserId: '12345',
    viewerCount: 14200,
    source: 'eventsub',
    triggeredAt: 5000,
  });

  // Incoming raid (from != current channel) must be ignored
  assert.equal(
    parseEventSubRaidNotification(
      {
        metadata: {
          message_type: 'notification',
          subscription_type: 'channel.raid',
        },
        payload: {
          event: {
            from_broadcaster_user_login: 'other_streamer',
            to_broadcaster_user_login: 'summit1g',
            viewer_count: 500,
          },
        },
      },
      'summit1g'
    ),
    null
  );

  // Self-raid must be ignored
  assert.equal(
    parseEventSubRaidNotification(
      {
        metadata: {
          message_type: 'notification',
          subscription_type: 'channel.raid',
        },
        payload: {
          event: {
            from_broadcaster_user_login: 'summit1g',
            to_broadcaster_user_login: 'summit1g',
          },
        },
      },
      'summit1g'
    ),
    null
  );
});

test('parseHermesRaidMessage triggers only on raid_go_v2 and ignores countdowns/cancellations', () => {
  const goMsg = {
    type: 'notification',
    notification: {
      type: 'pubsub',
      pubsub: JSON.stringify({
        type: 'raid_go_v2',
        raid: {
          target_id: '98765',
          target_login: 'maximilian_dood',
          target_display_name: 'Maximilian_DOOD',
          viewer_count: 4200,
        },
      }),
    },
  };

  assert.deepEqual(parseHermesRaidMessage(goMsg, 'summit1g', 9000), {
    fromLogin: 'summit1g',
    toLogin: 'maximilian_dood',
    toDisplayName: 'Maximilian_DOOD',
    toUserId: '98765',
    viewerCount: 4200,
    source: 'hermes',
    triggeredAt: 9000,
  });

  // Countdown tick must NOT switch the player yet
  const countdown = {
    type: 'notification',
    notification: {
      type: 'pubsub',
      pubsub: JSON.stringify({
        type: 'raid_update_v2',
        raid: {
          target_login: 'maximilian_dood',
          viewer_count: 4200,
        },
      }),
    },
  };
  assert.equal(parseHermesRaidMessage(countdown, 'summit1g'), null);

  // Cancelled raid must NOT switch
  const cancel = {
    type: 'notification',
    notification: {
      type: 'pubsub',
      pubsub: JSON.stringify({
        type: 'raid_cancel_v2',
        raid: { target_login: 'maximilian_dood' },
      }),
    },
  };
  assert.equal(parseHermesRaidMessage(cancel, 'summit1g'), null);

  // Legacy PubSub MESSAGE wrapper format also supported
  const legacy = {
    type: 'MESSAGE',
    data: {
      topic: 'raid.123',
      message: JSON.stringify({
        type: 'raid_go_v2',
        raid: {
          target_login: 'caseoh_',
          target_display_name: 'caseoh_',
        },
      }),
    },
  };
  assert.equal(parseHermesRaidMessage(legacy, 'summit1g')?.toLogin, 'caseoh_');
});

test('buildHermesRaidSubscribeFrame targets raid.<channelId> pubsub topic', () => {
  const frame = buildHermesRaidSubscribeFrame(
    '26490481',
    'req-1',
    'sub-1',
    '2026-12-27T00:00:00.000Z'
  );
  assert.deepEqual(frame, {
    type: 'subscribe',
    id: 'req-1',
    timestamp: '2026-12-27T00:00:00.000Z',
    subscribe: {
      id: 'sub-1',
      type: 'pubsub',
      pubsub: {
        topic: 'raid.26490481',
      },
    },
  });
});

test('shouldFollowOutgoingRaid deduplicates repeated events within window and allows later raids', () => {
  const target = {
    fromLogin: 'alpha',
    toLogin: 'beta',
    toDisplayName: 'Beta',
    source: 'eventsub' as const,
    triggeredAt: 1000,
  };
  assert.equal(shouldFollowOutgoingRaid(target, null, 1000), true);
  assert.equal(
    shouldFollowOutgoingRaid(target, { fromLogin: 'alpha', toLogin: 'beta', atMs: 1000 }, 5000),
    false
  );
  assert.equal(
    shouldFollowOutgoingRaid(target, { fromLogin: 'alpha', toLogin: 'beta', atMs: 1000 }, 20000),
    true
  );
  assert.equal(
    shouldFollowOutgoingRaid(
      { ...target, toLogin: 'gamma' },
      { fromLogin: 'alpha', toLogin: 'beta', atMs: 1000 },
      5000
    ),
    true
  );
});
