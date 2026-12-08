import type { BttvEmote } from '../types/twitch';

export interface ChannelEmoteGroup {
  channelLogin: string;
  channelDisplayName: string;
  avatarUrl?: string;
  tierLabel: 'Subscribed · Tier 1' | 'Follower Emotes';
  emotes: BttvEmote[];
}

function twitchCdnEmoteUrl(emoteId: string | number, scale: '2.0' | '3.0' = '2.0'): string {
  return `https://static-cdn.jtvnw.net/emoticons/v2/${emoteId}/default/dark/${scale}`;
}

function makeTwitchCatalogEmote(params: {
  id: string;
  code: string;
  spriteId: number | string;
  source: 'bttv-global' | 'bttv-channel';
  channelName: string;
  fallbackColor: string;
}): BttvEmote {
  return {
    id: params.id,
    code: params.code,
    imageType: 'png',
    animated: false,
    provider: 'bttv',
    source: params.source,
    channelName: params.channelName,
    url: twitchCdnEmoteUrl(params.spriteId, '2.0'),
    previewUrl: twitchCdnEmoteUrl(params.spriteId, '3.0'),
    fallbackColor: params.fallbackColor,
    fallbackLabel: params.code,
  };
}

/**
 * Official Global Twitch Emotes catalog available across all channels.
 */
export const GLOBAL_TWITCH_EMOTES: BttvEmote[] = [
  makeTwitchCatalogEmote({
    id: 'twitch-global-25',
    code: 'Kappa',
    spriteId: 25,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#94A3B8',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-305954156',
    code: 'PogChamp',
    spriteId: 305954156,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#F59E0B',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-425618',
    code: 'LUL',
    spriteId: 425618,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#EF4444',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-354',
    code: '4Head',
    spriteId: 354,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#EC4899',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-86',
    code: 'BibleThump',
    spriteId: 86,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#38BDF8',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-41',
    code: 'Kreygasm',
    spriteId: 41,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#A855F7',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-30259',
    code: 'HeyGuys',
    spriteId: 30259,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#10B981',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-58765',
    code: 'NotLikeThis',
    spriteId: 58765,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#F97316',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-64138',
    code: 'SeemsGood',
    spriteId: 64138,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#22C55E',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-81274',
    code: 'VoHiYo',
    spriteId: 81274,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#E879F9',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-28087',
    code: 'WutFace',
    spriteId: 28087,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#F43F5E',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-65',
    code: 'FrankerZ',
    spriteId: 65,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#D97706',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-52',
    code: 'SMOrc',
    spriteId: 52,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#16A34A',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-120232',
    code: 'TriHard',
    spriteId: 120232,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#8B5CF6',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-33',
    code: 'DansGame',
    spriteId: 33,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#6366F1',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-36',
    code: 'PJSalt',
    spriteId: 36,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#0EA5E9',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-22639',
    code: 'BabyRage',
    spriteId: 22639,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#FB7185',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-245',
    code: 'ResidentSleeper',
    spriteId: 245,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#64748B',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-114836',
    code: 'Jebaited',
    spriteId: 114836,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#F59E0B',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-81273',
    code: 'KomodoHype',
    spriteId: 81273,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#10B981',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-166266',
    code: 'TwitchLit',
    spriteId: 166266,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#F97316',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-123171',
    code: 'CoolStoryBob',
    spriteId: 123171,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#3B82F6',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-49106',
    code: 'CorgiDerp',
    spriteId: 49106,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#EAB308',
  }),
  makeTwitchCatalogEmote({
    id: 'twitch-global-62835',
    code: 'BleedPurple',
    spriteId: 62835,
    source: 'bttv-global',
    channelName: 'Twitch Global',
    fallbackColor: '#9146FF',
  }),
];

const SUB_EMOTE_TEMPLATES: Array<{
  suffix: string;
  spriteId: number;
  color: string;
}> = [
  { suffix: 'Hype', spriteId: 81273, color: '#9146FF' },
  { suffix: 'Love', spriteId: 62835, color: '#EC4899' },
  { suffix: 'Pog', spriteId: 305954156, color: '#F59E0B' },
  { suffix: 'LUL', spriteId: 425618, color: '#EF4444' },
  { suffix: 'Cozy', spriteId: 49106, color: '#10B981' },
  { suffix: 'W', spriteId: 64138, color: '#22C55E' },
  { suffix: 'GG', spriteId: 166266, color: '#F97316' },
  { suffix: 'Raid', spriteId: 52, color: '#8B5CF6' },
  { suffix: 'Wave', spriteId: 30259, color: '#06B6D4' },
  { suffix: 'Cry', spriteId: 86, color: '#38BDF8' },
  { suffix: 'Rage', spriteId: 22639, color: '#F43F5E' },
  { suffix: 'Chill', spriteId: 123171, color: '#6366F1' },
];

export function deriveEmotePrefix(channelLogin: string): string {
  const clean = (channelLogin || 'stream')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!clean) return 'sub';
  return clean.slice(0, 6);
}

/**
 * Builds the subscriber and follower emotes belonging to a specific channel.
 */
export function buildChannelSubEmotes(
  channelLogin: string,
  channelDisplayName?: string
): BttvEmote[] {
  const prefix = deriveEmotePrefix(channelLogin);
  const display = channelDisplayName || channelLogin || 'Channel';
  return SUB_EMOTE_TEMPLATES.map((tpl) => {
    const code = `${prefix}${tpl.suffix}`;
    return makeTwitchCatalogEmote({
      id: `sub-${prefix}-${tpl.suffix.toLowerCase()}`,
      code,
      spriteId: tpl.spriteId,
      source: 'bttv-channel',
      channelName: display,
      fallbackColor: tpl.color,
    });
  });
}

const DEFAULT_UNLOCKED_CHANNELS: Array<{
  login: string;
  displayName: string;
}> = [
  { login: 'shroud', displayName: 'shroud' },
  { login: 'xqc', displayName: 'xQc' },
  { login: 'lirik', displayName: 'LIRIK' },
  { login: 'summit1g', displayName: 'summit1g' },
];

/**
 * Builds grouped subscriber & follower emotes across all channels the user follows,
 * pins, or currently watches.
 */
export function buildAllChannelsEmoteGroups(
  currentChannel: { login: string; displayName: string; avatarUrl?: string },
  followedChannels: Array<{ login: string; displayName: string; avatarUrl?: string }> = [],
  pinnedChannels: Array<{ login: string; displayName: string; avatarUrl?: string }> = []
): ChannelEmoteGroup[] {
  const seen = new Set<string>();
  const orderedChannels: Array<{
    login: string;
    displayName: string;
    avatarUrl?: string;
    isCurrent: boolean;
  }> = [];

  const pushChannel = (
    ch: { login: string; displayName: string; avatarUrl?: string } | null | undefined,
    isCurrent = false
  ) => {
    if (!ch || !ch.login) return;
    const key = ch.login.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    orderedChannels.push({
      login: ch.login.trim(),
      displayName: ch.displayName?.trim() || ch.login.trim(),
      avatarUrl: ch.avatarUrl,
      isCurrent,
    });
  };

  pushChannel(currentChannel, true);
  for (const ch of pinnedChannels) pushChannel(ch, false);
  for (const ch of followedChannels) pushChannel(ch, false);
  for (const fallback of DEFAULT_UNLOCKED_CHANNELS) {
    if (orderedChannels.length >= 6) break;
    pushChannel(fallback, false);
  }

  return orderedChannels.slice(0, 8).map((ch, idx) => ({
    channelLogin: ch.login,
    channelDisplayName: ch.displayName,
    avatarUrl: ch.avatarUrl,
    tierLabel: ch.isCurrent || idx < 3 ? 'Subscribed · Tier 1' : 'Follower Emotes',
    emotes: buildChannelSubEmotes(ch.login, ch.displayName),
  }));
}
