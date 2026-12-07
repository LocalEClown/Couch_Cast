import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildTwitchBadgeLookup, resolveChatBadge, type TwitchBadgeDef } from './twitchBadges';

const GLOBAL_BADGES: TwitchBadgeDef[] = [
  {
    setId: 'moderator',
    version: '1',
    title: 'Moderator',
    imageUrl: 'https://static-cdn.jtvnw.net/badges/v1/mod/2',
  },
  {
    setId: 'subscriber',
    version: '0',
    title: 'Subscriber (Global)',
    imageUrl: 'https://static-cdn.jtvnw.net/badges/v1/global-sub-0/2',
  },
  {
    setId: 'subscriber',
    version: '6',
    title: '6-Month Subscriber (Global)',
    imageUrl: 'https://static-cdn.jtvnw.net/badges/v1/global-sub-6/2',
  },
];

const CHANNEL_BADGES: TwitchBadgeDef[] = [
  {
    setId: 'subscriber',
    version: '0',
    title: 'Channel Sub Base',
    imageUrl: 'https://static-cdn.jtvnw.net/badges/v1/ch-sub-0/2',
  },
  {
    setId: 'subscriber',
    version: '3',
    title: 'Channel 3-Month Sub',
    imageUrl: 'https://static-cdn.jtvnw.net/badges/v1/ch-sub-3/2',
  },
  {
    setId: 'subscriber',
    version: '3000',
    title: 'Channel Tier 3 Sub',
    imageUrl: 'https://static-cdn.jtvnw.net/badges/v1/ch-sub-3000/2',
  },
];

describe('twitchBadges', () => {
  it('prefers channel-specific subscriber icon over global star badge', () => {
    const lookup = buildTwitchBadgeLookup(GLOBAL_BADGES, CHANNEL_BADGES);
    const exact = resolveChatBadge('subscriber', '3', lookup);
    assert.equal(exact?.imageUrl, 'https://static-cdn.jtvnw.net/badges/v1/ch-sub-3/2');
  });

  it('resolves multi-month or tier subscriber badges to matching channel tier/tenure icon', () => {
    const lookup = buildTwitchBadgeLookup(GLOBAL_BADGES, CHANNEL_BADGES);
    // 12-month Tier 1 falls back to channel 3-month sub badge (highest <= 12)
    assert.equal(
      resolveChatBadge('subscriber', '12', lookup)?.imageUrl,
      'https://static-cdn.jtvnw.net/badges/v1/ch-sub-3/2'
    );
    // Tier 3 6-month (3006) resolves to channel Tier 3 (3000)
    assert.equal(
      resolveChatBadge('subscriber', '3006', lookup)?.imageUrl,
      'https://static-cdn.jtvnw.net/badges/v1/ch-sub-3000/2'
    );
    // Tier 2 1-month (2001) falls back cleanly to channel Tier 1 base instead of global
    assert.equal(
      resolveChatBadge('subscriber', '2001', lookup)?.imageUrl,
      'https://static-cdn.jtvnw.net/badges/v1/ch-sub-0/2'
    );
  });

  it('falls back to global badges when channel defines no custom badges', () => {
    const lookup = buildTwitchBadgeLookup(GLOBAL_BADGES, []);
    assert.equal(
      resolveChatBadge('moderator', '1', lookup)?.imageUrl,
      'https://static-cdn.jtvnw.net/badges/v1/mod/2'
    );
    assert.equal(
      resolveChatBadge('subscriber', '12', lookup)?.imageUrl,
      'https://static-cdn.jtvnw.net/badges/v1/global-sub-6/2'
    );
  });
});
