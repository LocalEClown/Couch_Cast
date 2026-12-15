import type {
  BttvEmote,
  ChatMessageKind,
  ChatMessageReply,
  ChatToken,
  ChatTopEvent,
  EmoteProvider,
  VideoQuality,
} from '../types/twitch';

const TWITCH_LOGIN_RE = /^[a-z0-9_]{2,25}$/;
const INVISIBLE_BYPASS_RE =
  /[\u034f\u180e\u200b-\u200f\u2060\ufe00-\ufe0f\ufeff\u{E0000}-\u{E007F}]/gu;

export interface ChannelValidationResult {
  valid: boolean;
  login: string;
  error?: string;
}

/**
 * Validates and normalizes a Twitch channel username or twitch.tv URL.
 */
export function validateChannelLogin(rawInput: string): ChannelValidationResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      login: '',
      error: 'Enter a Twitch channel name (for example, monstercat or gamesdonequick).',
    };
  }

  let candidate = trimmed.toLowerCase();

  const urlMatch = candidate.match(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/([a-z0-9_]+)(?:\/.*)?$/i);
  if (urlMatch && urlMatch[1]) {
    candidate = urlMatch[1].toLowerCase();
  }

  if (candidate.startsWith('@')) {
    candidate = candidate.slice(1);
  }

  if (!TWITCH_LOGIN_RE.test(candidate)) {
    return {
      valid: false,
      login: '',
      error: 'Channel names must be 2–25 characters using only letters, numbers, and underscores.',
    };
  }

  return { valid: true, login: candidate };
}

/**
 * Builds an official BetterTTV CDN URL (validated ID).
 */
export function buildBttvCdnUrl(emoteId: string, scale: '1x' | '2x' | '3x' = '2x'): string {
  const safeId = emoteId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `https://cdn.betterttv.net/emote/${safeId}/${scale}`;
}

export function getEmoteProviderLabel(provider: EmoteProvider | 'twitch'): string {
  switch (provider) {
    case 'bttv':
      return 'BetterTTV';
    case '7tv':
      return '7TV';
    case 'ffz':
      return 'FrankerFaceZ';
    case 'twitch':
      return 'Twitch';
  }
}

export interface ParsedIrcPrivmsg {
  channel: string;
  username: string;
  login: string;
  color: string;
  badges: string[];
  badgeVersions: Array<{ setId: string; version: string }>;
  text: string;
  twitchEmotesTag?: string;
  id: string;
  kind: ChatMessageKind;
  systemText?: string;
  bits?: number;
  highlightLabel?: string;
  announcementColor?: string;
  isGigantified?: boolean;
  isFirstMessage?: boolean;
  isSelf?: boolean;
  isMention?: boolean;
  isDirectReply?: boolean;
  replyTo?: ChatMessageReply;
}

const DEFAULT_CHAT_COLORS = [
  '#93C5FD',
  '#F9A8D4',
  '#86EFAC',
  '#FCD34D',
  '#C4B5FD',
  '#FCA5A5',
  '#5EEAD4',
];

function pickStableColor(username: string): string {
  let hash = 0;
  for (let i = 0; i < username.length; i += 1) {
    hash = (hash * 31 + username.charCodeAt(i)) >>> 0;
  }
  return DEFAULT_CHAT_COLORS[hash % DEFAULT_CHAT_COLORS.length];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unescapeIrcTagValue(value: string): string {
  if (!value) return '';
  return value.replace(/\\([s:\\rn])/g, (_m, code: string) => {
    switch (code) {
      case 's':
        return ' ';
      case ':':
        return ';';
      case '\\':
        return '\\';
      case 'r':
        return '';
      case 'n':
        return ' ';
      default:
        return code;
    }
  });
}

function parseIrcTags(tagsSection: string): Record<string, string> {
  const tags: Record<string, string> = {};
  if (!tagsSection) return tags;
  for (const pair of tagsSection.split(';')) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx > 0) {
      tags[pair.slice(0, eqIdx)] = pair.slice(eqIdx + 1);
    }
  }
  return tags;
}

function parseIrcBadges(badgesTag?: string): {
  badges: string[];
  badgeVersions: Array<{ setId: string; version: string }>;
} {
  const badges: string[] = [];
  const badgeVersions: Array<{ setId: string; version: string }> = [];
  if (!badgesTag) return { badges, badgeVersions };

  for (const entry of badgesTag.split(',')) {
    const slashIdx = entry.indexOf('/');
    const badgeName = (slashIdx >= 0 ? entry.slice(0, slashIdx) : entry).trim();
    const badgeVersion = (slashIdx >= 0 ? entry.slice(slashIdx + 1) : '1').trim() || '1';
    if (!badgeName) continue;
    badgeVersions.push({ setId: badgeName, version: badgeVersion });
    if (['broadcaster', 'moderator', 'vip', 'subscriber', 'staff', 'founder'].includes(badgeName)) {
      badges.push(badgeName);
    }
  }
  return { badges, badgeVersions };
}

function formatSubPlanLabel(plan?: string): string {
  if (!plan) return '';
  if (plan === 'Prime') return 'Prime';
  if (plan === '2000') return 'Tier 2';
  if (plan === '3000') return 'Tier 3';
  if (plan === '1000') return 'Tier 1';
  return '';
}

function formatPinnedAmount(tags: Record<string, string>): string | null {
  const rawAmt = Number.parseInt(tags['pinned-chat-paid-amount'] || '', 10);
  if (!Number.isFinite(rawAmt) || rawAmt <= 0) return null;
  const exp = Number.parseInt(tags['pinned-chat-paid-exponent'] || '2', 10);
  const divisor = Number.isFinite(exp) && exp >= 0 ? Math.pow(10, exp) : 100;
  const currency = (tags['pinned-chat-paid-currency'] || 'USD').toUpperCase();
  const value = rawAmt / divisor;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function resolveEffectiveNoticeMsgId(tags: Record<string, string>): string {
  const raw = (tags['msg-id'] || '').toLowerCase();
  if (raw === 'sharedchatnotice' && tags['source-msg-id']) {
    return tags['source-msg-id'].toLowerCase();
  }
  return raw;
}

/**
 * Checks whether a chat message mentions the signed-in Twitch user by username,
 * `@username`, or direct Twitch chat reply (`reply-parent-user-login`).
 */
export function isMentioningUser(
  text: string,
  viewerLogin?: string | null,
  replyParentLogin?: string | null,
  replyParentDisplayName?: string | null
): { mentioned: boolean; isDirectReply: boolean } {
  const cleanViewer = (viewerLogin || '').trim().replace(/^@+/, '').toLowerCase();
  if (!cleanViewer) {
    return { mentioned: false, isDirectReply: false };
  }

  const cleanReplyLogin = (replyParentLogin || '').trim().toLowerCase();
  const cleanReplyDisplay = (replyParentDisplayName || '').trim().toLowerCase();
  if (
    (cleanReplyLogin && cleanReplyLogin === cleanViewer) ||
    (cleanReplyDisplay && cleanReplyDisplay === cleanViewer)
  ) {
    return { mentioned: true, isDirectReply: true };
  }

  if (!text) {
    return { mentioned: false, isDirectReply: false };
  }

  const escaped = escapeRegExp(cleanViewer);
  const mentionRe = new RegExp(`(?:^|[^a-z0-9_])@?${escaped}(?=$|[^a-z0-9_])`, 'i');
  return {
    mentioned: mentionRe.test(text),
    isDirectReply: false,
  };
}

/**
 * Parses a raw Twitch IRCv3 PRIVMSG or USERNOTICE line into structured metadata,
 * message text, Power-Ups (Highlighted Message, Gigantify an Emote, Message Effects),
 * Bits cheers, subscriptions/gift subs/raids/announcements, reply context, and user mentions.
 */
export function parseIrcMessage(
  rawLine: string,
  viewerLogin?: string | null
): ParsedIrcPrivmsg | null {
  const line = rawLine.replace(/\r?\n$/, '');
  const isPrivmsg = line.includes(' PRIVMSG #');
  const isUserNotice = !isPrivmsg && line.includes(' USERNOTICE #');
  if (!isPrivmsg && !isUserNotice) {
    return null;
  }

  let tagsSection = '';
  let remainder = line;

  if (line.startsWith('@')) {
    const firstSpace = line.indexOf(' ');
    if (firstSpace === -1) return null;
    tagsSection = line.slice(1, firstSpace);
    remainder = line.slice(firstSpace + 1);
  }

  const tags = parseIrcTags(tagsSection);
  const { badges, badgeVersions } = parseIrcBadges(tags['badges']);
  const id = tags['id'] || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  if (isUserNotice) {
    const userNoticeMatch = remainder.match(/^:[^\s]+ USERNOTICE #([a-zA-Z0-9_]+)(?:\s+:(.*))?\s*$/);
    if (!userNoticeMatch) return null;

    const channel = userNoticeMatch[1].toLowerCase();
    const userText = (userNoticeMatch[2] || '').trim();
    const msgId = resolveEffectiveNoticeMsgId(tags);
    const login = (tags['login'] || '').trim().toLowerCase() || 'twitch';
    const displayName =
      unescapeIrcTagValue(tags['display-name'] || tags['login'] || '').trim() || 'Twitch';
    const rawColor = tags['color']?.trim();
    const color = /^#[0-9a-fA-F]{6}$/.test(rawColor || '')
      ? rawColor!
      : pickStableColor(displayName);
    const systemMsg = unescapeIrcTagValue(tags['system-msg'] || '').trim();

    let kind: ChatMessageKind = 'sub';
    let highlightLabel = 'Notice';
    let systemText: string | undefined = systemMsg || undefined;
    let announcementColor: string | undefined;

    if (msgId === 'submysterygift') {
      const count = Math.max(1, Number.parseInt(tags['msg-param-mass-gift-count'] || '1', 10) || 1);
      const tier = formatSubPlanLabel(tags['msg-param-sub-plan']);
      kind = 'gift-sub';
      highlightLabel = `${count} Gifted Sub${count === 1 ? '' : 's'}`;
      systemText =
        systemMsg ||
        `${displayName} is gifting ${count} ${tier ? `${tier} ` : ''}Sub${count === 1 ? '' : 's'} to the community!`;
    } else if (
      msgId === 'subgift' ||
      msgId === 'anonsubgift' ||
      msgId === 'giftpaidupgrade' ||
      msgId === 'anongiftpaidupgrade' ||
      msgId === 'standardpayforward' ||
      msgId === 'communitypayforward' ||
      msgId === 'rewardgift'
    ) {
      const recipient = unescapeIrcTagValue(
        tags['msg-param-recipient-display-name'] || tags['msg-param-recipient-user-name'] || ''
      ).trim();
      const gifter = msgId.startsWith('anon') ? 'Anonymous' : displayName;
      const tier = formatSubPlanLabel(tags['msg-param-sub-plan']);
      kind = 'gift-sub';
      highlightLabel = 'Gift Sub';
      systemText =
        systemMsg ||
        (recipient
          ? `${gifter} gifted a ${tier ? `${tier} ` : ''}Sub to ${recipient}!`
          : `${gifter} gifted a Sub!`);
    } else if (msgId === 'sub' || msgId === 'resub' || msgId === 'primepaidupgrade') {
      const months =
        Number.parseInt(
          tags['msg-param-cumulative-months'] || tags['msg-param-months'] || '0',
          10
        ) || 0;
      const tier = formatSubPlanLabel(tags['msg-param-sub-plan']);
      kind = 'sub';
      highlightLabel =
        months > 1
          ? `${tier ? `${tier} · ` : ''}${months} Months`
          : tier
            ? `${tier} Sub`
            : 'New Subscriber';
      systemText =
        systemMsg ||
        (months > 1
          ? `${displayName} subscribed${tier ? ` (${tier})` : ''} for ${months} months!`
          : `${displayName} subscribed${tier ? ` (${tier})` : ''}!`);
    } else if (msgId === 'raid') {
      const viewers = Number.parseInt(tags['msg-param-viewerCount'] || '0', 10) || 0;
      const raider =
        unescapeIrcTagValue(tags['msg-param-displayName'] || '').trim() || displayName;
      kind = 'raid';
      highlightLabel = viewers > 0 ? `Raid · ${viewers.toLocaleString()} viewers` : 'Raid';
      systemText =
        systemMsg ||
        (viewers > 0
          ? `${raider} is raiding with a party of ${viewers.toLocaleString()}!`
          : `${raider} is raiding!`);
    } else if (msgId === 'announcement') {
      kind = 'announcement';
      highlightLabel = 'Announcement';
      announcementColor = (tags['msg-param-color'] || 'PRIMARY').toUpperCase();
      systemText = systemMsg || undefined;
    } else if (msgId === 'bitsbadgetier') {
      const threshold = Number.parseInt(tags['msg-param-threshold'] || '0', 10) || 0;
      kind = 'cheer';
      highlightLabel =
        threshold > 0 ? `${threshold.toLocaleString()} Bits Badge` : 'Bits Milestone';
      systemText = systemMsg || `${displayName} unlocked a Bits badge!`;
    } else if (msgId.includes('hype') || /hype\s*train/i.test(systemMsg)) {
      kind = 'hype-train';
      highlightLabel = 'Hype Train';
      systemText = systemMsg || `Hype Train in #${channel}!`;
    } else if (msgId === 'viewermilestone') {
      const value = tags['msg-param-value'] || '';
      kind = 'sub';
      highlightLabel = value ? `Watch Streak · ${value}` : 'Milestone';
      systemText = systemMsg || `${displayName} reached a channel milestone!`;
    } else if (!systemMsg && !userText) {
      return null;
    }

    const cleanViewerNotice = (viewerLogin || '').trim().replace(/^@+/, '').toLowerCase();
    const isSelfNotice = Boolean(cleanViewerNotice && login === cleanViewerNotice);
    const mentionCheck = isMentioningUser(userText || systemText || '', viewerLogin);

    return {
      channel,
      username: displayName,
      login,
      color,
      badges,
      badgeVersions,
      text: userText,
      twitchEmotesTag: tags['emotes'] || undefined,
      id,
      kind,
      systemText: systemText || undefined,
      highlightLabel,
      announcementColor,
      isSelf: isSelfNotice || undefined,
      isMention: mentionCheck.mentioned && !isSelfNotice,
      isDirectReply: false,
    };
  }

  const privmsgMatch = remainder.match(/^:([^!\s]+)![^\s]+ PRIVMSG #([a-zA-Z0-9_]+) :(.*)$/);
  if (!privmsgMatch) {
    return null;
  }

  const fallbackLogin = privmsgMatch[1].toLowerCase();
  const channel = privmsgMatch[2].toLowerCase();
  const text = privmsgMatch[3];
  const displayName =
    unescapeIrcTagValue(tags['display-name'] || '').trim() || privmsgMatch[1];
  const rawColor = tags['color']?.trim();
  const color = /^#[0-9a-fA-F]{6}$/.test(rawColor || '') ? rawColor! : pickStableColor(displayName);

  const msgId = (tags['msg-id'] || '').toLowerCase();
  const bits = Number.parseInt(tags['bits'] || '0', 10) || 0;
  const isFirstMessage = tags['first-msg'] === '1';
  const pinnedAmount = tags['pinned-chat-paid-amount'] ? formatPinnedAmount(tags) : null;

  const replyParentLogin = (tags['reply-parent-user-login'] || '').trim();
  const replyParentDisplay = unescapeIrcTagValue(
    tags['reply-parent-display-name'] || replyParentLogin
  ).trim();
  const replyParentBody = unescapeIrcTagValue(tags['reply-parent-msg-body'] || '').trim();
  const replyTo: ChatMessageReply | undefined = replyParentDisplay
    ? {
        login: replyParentLogin.toLowerCase(),
        username: replyParentDisplay,
        messageBody: replyParentBody,
      }
    : undefined;

  const isGigantified = msgId === 'gigantified-emote-message';
  let kind: ChatMessageKind = 'normal';
  let highlightLabel: string | undefined;

  if (pinnedAmount) {
    kind = 'pinned-paid';
    highlightLabel = `Pinned · ${pinnedAmount}`;
  } else if (isGigantified) {
    kind = 'gigantified';
    highlightLabel = bits > 0 ? `Gigantified Emote · ${bits.toLocaleString()} Bits` : 'Gigantified Emote';
  } else if (bits > 0) {
    kind = 'cheer';
    highlightLabel = `${bits.toLocaleString()} Bit${bits === 1 ? '' : 's'}`;
  } else if (msgId === 'highlighted-message') {
    kind = 'highlighted';
    highlightLabel = 'Highlighted Message';
  } else if (msgId === 'animated-message') {
    kind = 'animated';
    highlightLabel = 'Message Effect';
  }

  const cleanViewer = (viewerLogin || '').trim().replace(/^@+/, '').toLowerCase();
  const isSelf = Boolean(cleanViewer && fallbackLogin === cleanViewer);
  const mentionCheck =
    cleanViewer && !isSelf
      ? isMentioningUser(text, cleanViewer, replyTo?.login, replyTo?.username)
      : { mentioned: false, isDirectReply: false };

  return {
    channel,
    username: displayName,
    login: fallbackLogin,
    color,
    badges,
    badgeVersions,
    text,
    twitchEmotesTag: tags['emotes'] || undefined,
    id,
    kind,
    bits: bits > 0 ? bits : undefined,
    highlightLabel,
    isGigantified: isGigantified || undefined,
    isFirstMessage: isFirstMessage || undefined,
    isSelf: isSelf || undefined,
    isMention: mentionCheck.mentioned || undefined,
    isDirectReply: mentionCheck.isDirectReply || undefined,
    replyTo,
  };
}

function truncateBannerText(value: string | undefined, maxLen: number): string | undefined {
  const cleaned = (value || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Parses live Twitch IRCv3 USERNOTICE and special PRIVMSG lines into collapsible top-of-chat banner events
 * (gift subs, subs/resubs, bits cheers, hype train notices, raids, announcements, pinned paid comments,
 * and @mentions / direct replies targeting the signed-in Twitch user).
 */
export function parseIrcChatEvent(
  rawLine: string,
  now = Date.now(),
  viewerLogin?: string | null
): ChatTopEvent | null {
  const line = rawLine.replace(/\r?\n$/, '');
  if (!line.startsWith('@')) return null;

  const firstSpace = line.indexOf(' ');
  if (firstSpace === -1) return null;
  const tags = parseIrcTags(line.slice(1, firstSpace));
  const remainder = line.slice(firstSpace + 1);

  const eventId = tags['id'] || `irc-evt-${now}-${Math.random().toString(36).slice(2, 7)}`;

  // 1. USERNOTICE events (gift subs, subs, raids, announcements, bits milestones, hype train notices)
  const userNoticeMatch = remainder.match(/^:[^\s]+ USERNOTICE #([a-zA-Z0-9_]+)(?:\s+:(.*))?\s*$/);
  if (userNoticeMatch) {
    const channel = userNoticeMatch[1].toLowerCase();
    const userMessage = (userNoticeMatch[2] || '').trim();
    const msgId = resolveEffectiveNoticeMsgId(tags);
    const login = (tags['login'] || '').trim().toLowerCase() || undefined;
    const displayName =
      unescapeIrcTagValue(tags['display-name'] || tags['login'] || '').trim() || 'A viewer';
    const systemMsg = unescapeIrcTagValue(tags['system-msg'] || '').trim();

    if (msgId === 'submysterygift') {
      const count = Math.max(1, Number.parseInt(tags['msg-param-mass-gift-count'] || '1', 10) || 1);
      const tier = formatSubPlanLabel(tags['msg-param-sub-plan']);
      const totalGifted = Number.parseInt(tags['msg-param-sender-count'] || '0', 10) || 0;
      return {
        id: eventId,
        kind: 'gift-sub',
        badgeText: `${count} GIFTED`,
        title:
          truncateBannerText(
            `${displayName} gifted ${count} ${tier ? `${tier} ` : ''}Sub${count === 1 ? '' : 's'}!`,
            64
          ) || `${displayName} gifted ${count}!`,
        subtitle: totalGifted > count ? `${totalGifted.toLocaleString()} total gifted` : undefined,
        senderLogin: login,
        senderUsername: displayName,
        rawMessageText: systemMsg || undefined,
        createdAt: now,
        expiresAt: now + 18_000,
        source: 'irc',
      };
    }

    if (
      msgId === 'subgift' ||
      msgId === 'anonsubgift' ||
      msgId === 'giftpaidupgrade' ||
      msgId === 'anongiftpaidupgrade' ||
      msgId === 'standardpayforward' ||
      msgId === 'communitypayforward' ||
      msgId === 'rewardgift'
    ) {
      const recipient = unescapeIrcTagValue(
        tags['msg-param-recipient-display-name'] || tags['msg-param-recipient-user-name'] || ''
      ).trim();
      const gifter = msgId.startsWith('anon') ? 'Anonymous' : displayName;
      const tier = formatSubPlanLabel(tags['msg-param-sub-plan']);
      return {
        id: eventId,
        kind: 'gift-sub',
        badgeText: 'GIFT SUB',
        title:
          truncateBannerText(
            recipient
              ? `${gifter} gifted ${tier ? `${tier} ` : ''}to ${recipient}`
              : `${gifter} gifted a sub!`,
            64
          ) || `${gifter} gifted a sub!`,
        subtitle: truncateBannerText(userMessage, 64),
        senderLogin: msgId.startsWith('anon') ? undefined : login,
        senderUsername: msgId.startsWith('anon') ? undefined : displayName,
        rawMessageText: userMessage || systemMsg || undefined,
        createdAt: now,
        expiresAt: now + 14_000,
        source: 'irc',
      };
    }

    if (msgId === 'sub' || msgId === 'resub' || msgId === 'primepaidupgrade') {
      const months =
        Number.parseInt(
          tags['msg-param-cumulative-months'] || tags['msg-param-months'] || '0',
          10
        ) || 0;
      const tier = formatSubPlanLabel(tags['msg-param-sub-plan']);
      return {
        id: eventId,
        kind: 'sub',
        badgeText: months > 1 ? `${months}M SUB` : 'SUB',
        title:
          truncateBannerText(
            months > 1
              ? `${displayName} resubbed (${months}m${tier ? ` · ${tier}` : ''})`
              : `${displayName} subscribed${tier ? ` (${tier})` : ''}!`,
            64
          ) || `${displayName} subscribed!`,
        subtitle: truncateBannerText(userMessage, 64),
        senderLogin: login,
        senderUsername: displayName,
        rawMessageText: userMessage || systemMsg || undefined,
        createdAt: now,
        expiresAt: now + 12_000,
        source: 'irc',
      };
    }

    if (msgId === 'bitsbadgetier') {
      const threshold = Number.parseInt(tags['msg-param-threshold'] || '0', 10) || 0;
      return {
        id: eventId,
        kind: 'cheer',
        badgeText: threshold > 0 ? `${threshold.toLocaleString()} BITS` : 'BITS BADGE',
        title:
          truncateBannerText(
            threshold > 0
              ? `${displayName} hit ${threshold.toLocaleString()} Bits!`
              : `${displayName} Bits badge!`,
            64
          ) || `${displayName} Bits badge!`,
        subtitle: truncateBannerText(userMessage, 64),
        senderLogin: login,
        senderUsername: displayName,
        rawMessageText: userMessage || systemMsg || undefined,
        createdAt: now,
        expiresAt: now + 12_000,
        source: 'irc',
      };
    }

    if (msgId === 'raid') {
      const viewers = Number.parseInt(tags['msg-param-viewerCount'] || '0', 10) || 0;
      const raider =
        unescapeIrcTagValue(tags['msg-param-displayName'] || '').trim() || displayName;
      return {
        id: eventId,
        kind: 'raid',
        badgeText: 'RAID',
        title:
          truncateBannerText(
            viewers > 0 ? `${raider} raided (${viewers.toLocaleString()})` : `${raider} is raiding!`,
            64
          ) || `${raider} is raiding!`,
        subtitle: undefined,
        createdAt: now,
        expiresAt: now + 20_000,
        source: 'irc',
      };
    }

    if (msgId === 'announcement') {
      return {
        id: eventId,
        kind: 'announcement',
        badgeText: 'ANNOUNCEMENT',
        title:
          truncateBannerText(userMessage || systemMsg || displayName, 64) || displayName,
        subtitle: userMessage ? truncateBannerText(displayName, 40) : undefined,
        senderLogin: login,
        senderUsername: displayName,
        rawMessageText: userMessage || systemMsg || undefined,
        createdAt: now,
        expiresAt: now + 24_000,
        source: 'irc',
      };
    }

    if (msgId.includes('hype') || /hype\s*train/i.test(systemMsg)) {
      const levelMatch = systemMsg.match(/level\s*(\d+)/i);
      return {
        id: eventId,
        kind: 'hype-train',
        badgeText: levelMatch ? `HYPE LVL ${levelMatch[1]}` : 'HYPE TRAIN',
        title:
          truncateBannerText(systemMsg || `Hype Train active in #${channel}!`, 64) ||
          'Hype Train active!',
        subtitle: truncateBannerText(userMessage, 64),
        progressPercent: 65,
        createdAt: now,
        expiresAt: now + 60_000,
        source: 'irc',
      };
    }

    return null;
  }

  // 2. Special PRIVMSG events (Mentions/Direct Replies, Pinned Hype Chat, Bits cheers)
  const privmsgMatch = remainder.match(/^:([^!\s]+)![^\s]+ PRIVMSG #([a-zA-Z0-9_]+) :(.*)$/);
  if (!privmsgMatch) return null;

  const fallbackLogin = privmsgMatch[1].toLowerCase();
  const text = (privmsgMatch[3] || '').trim();
  const displayName = unescapeIrcTagValue(tags['display-name'] || '').trim() || privmsgMatch[1];

  const cleanViewer = (viewerLogin || '').trim().replace(/^@+/, '').toLowerCase();
  if (cleanViewer && fallbackLogin !== cleanViewer) {
    const replyParentLogin = (tags['reply-parent-user-login'] || '').trim();
    const replyParentDisplay = unescapeIrcTagValue(
      tags['reply-parent-display-name'] || replyParentLogin
    ).trim();
    const mentionCheck = isMentioningUser(
      text,
      cleanViewer,
      replyParentLogin,
      replyParentDisplay
    );
    if (mentionCheck.mentioned) {
      return {
        id: `mention-${eventId}`,
        kind: 'mention',
        badgeText: mentionCheck.isDirectReply ? 'REPLY TO YOU' : '@MENTION',
        title:
          truncateBannerText(
            mentionCheck.isDirectReply
              ? `${displayName} replied to you`
              : `${displayName} mentioned you`,
            64
          ) || `${displayName} mentioned you`,
        subtitle: truncateBannerText(text, 64),
        senderLogin: fallbackLogin,
        senderUsername: displayName,
        rawMessageText: text,
        createdAt: now,
        expiresAt: now + 9_000,
        source: 'irc',
      };
    }
  }

  if (tags['pinned-chat-paid-amount']) {
    const amountLabel = formatPinnedAmount(tags);
    return {
      id: eventId,
      kind: 'pinned',
      badgeText: amountLabel ? `PINNED · ${amountLabel}` : 'PINNED',
      title: truncateBannerText(text || displayName, 64) || displayName,
      subtitle: truncateBannerText(displayName, 40),
      senderLogin: fallbackLogin,
      senderUsername: displayName,
      rawMessageText: text || undefined,
      createdAt: now,
      expiresAt: now + 45_000,
      source: 'irc',
    };
  }

  const bits = Number.parseInt(tags['bits'] || '0', 10) || 0;
  if (bits > 0) {
    return {
      id: eventId,
      kind: 'cheer',
      badgeText: `${bits.toLocaleString()} BIT${bits === 1 ? '' : 'S'}`,
      title:
        truncateBannerText(
          `${displayName} cheered ${bits.toLocaleString()} Bit${bits === 1 ? '' : 's'}!`,
          64
        ) || `${displayName} cheered!`,
      subtitle: truncateBannerText(text, 64),
      senderLogin: fallbackLogin,
      senderUsername: displayName,
      rawMessageText: text || undefined,
      createdAt: now,
      expiresAt: now + 12_000,
      source: 'irc',
    };
  }

  return null;
}

interface TwitchEmoteSpan {
  start: number;
  end: number;
  id: string;
}

function parseTwitchEmoteTag(tag?: string): TwitchEmoteSpan[] {
  if (!tag) return [];
  const spans: TwitchEmoteSpan[] = [];
  for (const group of tag.split('/')) {
    const [id, ranges] = group.split(':');
    if (!id || !ranges) continue;
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) continue;
    for (const range of ranges.split(',')) {
      const [startStr, endStr] = range.split('-');
      const start = Number.parseInt(startStr, 10);
      const end = Number.parseInt(endStr, 10);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        spans.push({ start, end, id: safeId });
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/**
 * Tokenizes a chat message into plain text segments, native Twitch emotes (Unicode-safe),
 * and BetterTTV / 7TV / FrankerFaceZ emotes (ignoring Chatterino invisible bypass chars).
 */
export function tokenizeChatMessage(
  text: string,
  bttvMap: Map<string, BttvEmote>,
  twitchEmotesTag?: string,
  channelName?: string
): ChatToken[] {
  const tokens: ChatToken[] = [];
  const twitchSpans = parseTwitchEmoteTag(twitchEmotesTag);

  const pushWordCheckedSegment = (segment: string) => {
    if (!segment) return;
    const parts = segment.split(/(\s+)/);
    let textBuffer = '';

    const flushText = () => {
      if (textBuffer) {
        tokens.push({ type: 'text', value: textBuffer });
        textBuffer = '';
      }
    };

    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        textBuffer += part;
        continue;
      }

      const cleanedWord = part.replace(INVISIBLE_BYPASS_RE, '');
      const thirdPartyEmote = cleanedWord ? bttvMap.get(cleanedWord) : undefined;
      if (thirdPartyEmote) {
        flushText();
        tokens.push({ type: 'bttv', emote: thirdPartyEmote });
      } else {
        textBuffer += part;
      }
    }

    flushText();
  };

  if (twitchSpans.length === 0) {
    pushWordCheckedSegment(text);
    return tokens;
  }

  // Twitch IRC emote indices are Unicode code point indices (not UTF-16 code units)
  const chars = Array.from(text);
  let cursor = 0;

  for (const span of twitchSpans) {
    if (span.start < cursor || span.end >= chars.length) continue;
    if (span.start > cursor) {
      pushWordCheckedSegment(chars.slice(cursor, span.start).join(''));
    }
    const code = chars.slice(span.start, span.end + 1).join('');
    tokens.push({
      type: 'twitch-emote',
      id: span.id,
      code,
      url: `https://static-cdn.jtvnw.net/emoticons/v2/${span.id}/default/dark/2.0`,
      previewUrl: `https://static-cdn.jtvnw.net/emoticons/v2/${span.id}/default/dark/3.0`,
      channelName,
    });
    cursor = span.end + 1;
  }

  if (cursor < chars.length) {
    pushWordCheckedSegment(chars.slice(cursor).join(''));
  }

  return tokens;
}

/**
 * Formats viewer counts cleanly with tabular precision (e.g., 14.2K, 842).
 */
export function formatViewerCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return '0';
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1)}K`;
  }
  return String(Math.round(count));
}

/**
 * Computes spatial 10-foot D-Pad / arrow-key focus index inside a uniform card grid.
 */
export function computeNextGridIndex(
  currentIndex: number,
  direction: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown',
  totalItems: number,
  columns: number
): number {
  if (totalItems <= 0 || columns <= 0) return 0;
  const clamped = Math.max(0, Math.min(currentIndex, totalItems - 1));

  switch (direction) {
    case 'ArrowRight':
      return Math.min(totalItems - 1, clamped + 1);
    case 'ArrowLeft':
      return Math.max(0, clamped - 1);
    case 'ArrowDown': {
      const next = clamped + columns;
      return next < totalItems ? next : clamped;
    }
    case 'ArrowUp': {
      const prev = clamped - columns;
      return prev >= 0 ? prev : clamped;
    }
  }
}

export interface HlsLevelLike {
  height?: number;
  frameRate?: number;
  bitrate?: number;
}

/**
 * Selects the best matching HLS level index for a requested VideoQuality (including 360p/480p previews).
 * Returns -1 for automatic adaptive bitrate selection.
 */
export function selectHlsLevelForQuality(
  levels: HlsLevelLike[],
  quality: VideoQuality
): number {
  if (quality === 'auto' || levels.length === 0) {
    return -1;
  }

  const targetHeight =
    quality === '1080p60' || quality === '1080p30'
      ? 1080
      : quality === '720p60'
        ? 720
        : quality === '480p'
          ? 480
          : 360;
  const preferHighFps = quality === '1080p60' || quality === '720p60';

  let bestIndex = -1;
  let bestScore = -Infinity;

  for (let i = 0; i < levels.length; i += 1) {
    const level = levels[i];
    const h = level.height ?? 0;
    if (h <= 0) continue; // skip audio-only
    const fps = level.frameRate ?? 30;
    const heightPenalty = Math.abs(h - targetHeight) * 10;
    const fpsBonus = preferHighFps ? (fps >= 50 ? 200 : 0) : fps <= 35 ? 100 : 0;
    const bitrateTieBreak = (level.bitrate ?? 0) / 1_000_000;
    const score = 10_000 - heightPenalty + fpsBonus + bitrateTieBreak;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  return bestIndex;
}

/**
 * Resolves root-relative /api/twitch/variant?... and /api/twitch/vod-variant?... URLs
 * inside a Blob-backed HLS manifest against the browser origin so hls.js can fetch them via same-origin XHR.
 */
export function resolveLocalHlsManifestUrls(manifestText: string, origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return manifestText.replace(
    /(^|\r?\n|URI=")(\/api\/twitch\/(?:variant|vod-variant|vod-seg)\?[^\s"'\r\n]+)/g,
    `$1${cleanOrigin}$2`
  );
}
