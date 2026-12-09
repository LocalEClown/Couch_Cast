import type {
  ChatMessage,
  ChatNotificationRule,
  ChatNotificationSettings,
  ChatNotificationType,
  ChatTopEvent,
} from '../types/twitch';

export interface ChatNotificationDescriptor {
  type: ChatNotificationType;
  label: string;
  description: string;
  defaultRule: ChatNotificationRule;
}

export const CHAT_NOTIFICATION_DESCRIPTORS: ReadonlyArray<ChatNotificationDescriptor> = [
  {
    type: 'mention',
    label: '@Mentions & Replies',
    description: 'Messages naming your Twitch username or replying directly to you.',
    defaultRule: { showTopBanner: true, durationSeconds: 10, showInChat: true },
  },
  {
    type: 'poll',
    label: 'Polls',
    description: 'Channel polls with live voting percentages and results.',
    defaultRule: { showTopBanner: true, durationSeconds: 15, showInChat: true },
  },
  {
    type: 'prediction',
    label: 'Predictions (Bets)',
    description: 'Channel point predictions/bets with live outcome odds.',
    defaultRule: { showTopBanner: true, durationSeconds: 90, showInChat: true },
  },
  {
    type: 'gift-sub',
    label: 'Gift Subs',
    description: 'Single gift subscriptions and community mystery gift bursts.',
    defaultRule: { showTopBanner: true, durationSeconds: 15, showInChat: true },
  },
  {
    type: 'sub',
    label: 'Subscriptions & Resubs',
    description: 'New channel subscriptions, resubs, and Prime upgrades.',
    defaultRule: { showTopBanner: true, durationSeconds: 10, showInChat: true },
  },
  {
    type: 'cheer',
    label: 'Bits & Cheers',
    description: 'Bits cheer messages and Bits badge milestone alerts.',
    defaultRule: { showTopBanner: true, durationSeconds: 15, showInChat: true },
  },
  {
    type: 'hype-train',
    label: 'Hype Trains',
    description: 'Active Hype Train level progress and completion notices.',
    defaultRule: { showTopBanner: true, durationSeconds: 15, showInChat: true },
  },
  {
    type: 'raid',
    label: 'Raids',
    description: 'Incoming channel raids and raider viewer counts.',
    defaultRule: { showTopBanner: true, durationSeconds: 10, showInChat: true },
  },
  {
    type: 'announcement',
    label: 'Announcements',
    description: 'Moderator and broadcaster chat announcements.',
    defaultRule: { showTopBanner: true, durationSeconds: 90, showInChat: true },
  },
  {
    type: 'pinned',
    label: 'Pinned Messages',
    description: 'Pinned Hype Chats and highlighted pinned comments.',
    defaultRule: { showTopBanner: true, durationSeconds: 0, showInChat: true },
  },
];

export const CHAT_NOTIFICATION_DURATION_PRESETS = [5, 8, 10, 12, 15, 20, 30, 45, 60, 90, 120, 0] as const;

export const MIN_NOTIFICATION_DURATION_SEC = 3;
export const MAX_NOTIFICATION_DURATION_SEC = 180;

export function clampNotificationDurationSeconds(value: unknown, fallback = 12): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (rounded <= 0) return 0;
  return Math.max(MIN_NOTIFICATION_DURATION_SEC, Math.min(MAX_NOTIFICATION_DURATION_SEC, rounded));
}

export function formatNotificationDurationLabel(durationSeconds: number): string {
  const clean = clampNotificationDurationSeconds(durationSeconds, 12);
  if (clean === 0) return 'Until closed';
  if (clean >= 60 && clean % 60 === 0) {
    return `${clean / 60}m`;
  }
  return `${clean}s`;
}

export function stepNotificationDuration(currentSeconds: number, delta: -1 | 1): number {
  const presets = CHAT_NOTIFICATION_DURATION_PRESETS;
  const clean = clampNotificationDurationSeconds(currentSeconds, 12);
  const exactIdx = presets.indexOf(clean as (typeof presets)[number]);
  if (exactIdx >= 0) {
    const nextIdx = Math.max(0, Math.min(presets.length - 1, exactIdx + delta));
    return presets[nextIdx];
  }
  if (delta < 0) {
    for (let i = presets.length - 2; i >= 0; i -= 1) {
      if (presets[i] < clean) return presets[i];
    }
    return presets[0];
  }
  for (let i = 0; i < presets.length - 1; i += 1) {
    if (presets[i] > clean) return presets[i];
  }
  return 0;
}

export function getDefaultChatNotificationSettings(): ChatNotificationSettings {
  const rules = {} as Record<ChatNotificationType, ChatNotificationRule>;
  for (const desc of CHAT_NOTIFICATION_DESCRIPTORS) {
    rules[desc.type] = { ...desc.defaultRule };
  }
  return { rules };
}

export function sanitizeChatNotificationSettings(raw: unknown): ChatNotificationSettings {
  const defaults = getDefaultChatNotificationSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const rawRec = raw as { rules?: unknown };
  const rawRules =
    rawRec.rules && typeof rawRec.rules === 'object'
      ? (rawRec.rules as Record<string, unknown>)
      : (raw as Record<string, unknown>);

  for (const desc of CHAT_NOTIFICATION_DESCRIPTORS) {
    const entry = rawRules?.[desc.type];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Partial<ChatNotificationRule>;
    defaults.rules[desc.type] = {
      showTopBanner:
        typeof rec.showTopBanner === 'boolean' ? rec.showTopBanner : desc.defaultRule.showTopBanner,
      durationSeconds:
        rec.durationSeconds !== undefined
          ? clampNotificationDurationSeconds(rec.durationSeconds, desc.defaultRule.durationSeconds)
          : desc.defaultRule.durationSeconds,
      showInChat:
        typeof rec.showInChat === 'boolean' ? rec.showInChat : desc.defaultRule.showInChat,
    };
  }

  return defaults;
}

export function getNotificationRule(
  settings: ChatNotificationSettings | undefined,
  type: ChatNotificationType
): ChatNotificationRule {
  const fallback =
    CHAT_NOTIFICATION_DESCRIPTORS.find((d) => d.type === type)?.defaultRule ?? {
      showTopBanner: true,
      durationSeconds: 12,
      showInChat: true,
    };
  const rule = settings?.rules?.[type];
  if (!rule) return { ...fallback };
  return {
    showTopBanner: typeof rule.showTopBanner === 'boolean' ? rule.showTopBanner : fallback.showTopBanner,
    durationSeconds: clampNotificationDurationSeconds(rule.durationSeconds, fallback.durationSeconds),
    showInChat: typeof rule.showInChat === 'boolean' ? rule.showInChat : fallback.showInChat,
  };
}

export function updateNotificationRule(
  settings: ChatNotificationSettings | undefined,
  type: ChatNotificationType,
  patch: Partial<ChatNotificationRule>
): ChatNotificationSettings {
  const sanitized = sanitizeChatNotificationSettings(settings);
  const current = sanitized.rules[type];
  return {
    rules: {
      ...sanitized.rules,
      [type]: {
        showTopBanner:
          typeof patch.showTopBanner === 'boolean' ? patch.showTopBanner : current.showTopBanner,
        durationSeconds:
          patch.durationSeconds !== undefined
            ? clampNotificationDurationSeconds(patch.durationSeconds, current.durationSeconds)
            : current.durationSeconds,
        showInChat:
          typeof patch.showInChat === 'boolean' ? patch.showInChat : current.showInChat,
      },
    },
  };
}

export function applyDurationToAllNotificationRules(
  settings: ChatNotificationSettings | undefined,
  durationSeconds: number
): ChatNotificationSettings {
  const sanitized = sanitizeChatNotificationSettings(settings);
  const cleanDuration = clampNotificationDurationSeconds(durationSeconds, 12);
  const nextRules = { ...sanitized.rules };
  for (const desc of CHAT_NOTIFICATION_DESCRIPTORS) {
    nextRules[desc.type] = {
      ...nextRules[desc.type],
      durationSeconds: cleanDuration,
    };
  }
  return { rules: nextRules };
}

export function mapChatMessageToNotificationType(msg: ChatMessage): ChatNotificationType | null {
  if (msg.isMention) return 'mention';
  switch (msg.kind) {
    case 'poll':
      return 'poll';
    case 'prediction':
      return 'prediction';
    case 'gift-sub':
      return 'gift-sub';
    case 'sub':
      return 'sub';
    case 'cheer':
      return 'cheer';
    case 'hype-train':
      return 'hype-train';
    case 'raid':
      return 'raid';
    case 'announcement':
      return 'announcement';
    case 'pinned-paid':
      return 'pinned';
    default:
      if (msg.bits && msg.bits > 0) return 'cheer';
      return null;
  }
}

export function shouldShowMessageInChat(
  msg: ChatMessage,
  settings: ChatNotificationSettings | undefined
): boolean {
  const kind = mapChatMessageToNotificationType(msg);
  if (!kind) return true;
  return getNotificationRule(settings, kind).showInChat;
}

export function shouldShowTopEventBanner(
  event: ChatTopEvent,
  settings: ChatNotificationSettings | undefined
): boolean {
  if (event.kind === 'layout') return true;
  return getNotificationRule(settings, event.kind).showTopBanner;
}

export function computeTopEventExpiresAt(
  event: ChatTopEvent,
  settings: ChatNotificationSettings | undefined
): number | undefined {
  if (event.kind === 'layout') return event.expiresAt;
  const rule = getNotificationRule(settings, event.kind);
  if (rule.durationSeconds <= 0) {
    return undefined;
  }
  return event.createdAt + rule.durationSeconds * 1000;
}

export function createInChatEventMessage(
  event: ChatTopEvent,
  timestamp: string
): ChatMessage | null {
  if (event.kind !== 'poll' && event.kind !== 'prediction') {
    return null;
  }
  const isPrediction = event.kind === 'prediction';
  const label = event.badgeText || (isPrediction ? 'PREDICTION' : 'POLL');
  return {
    id: `inchat-${event.id}`,
    eventId: event.id,
    username: isPrediction ? 'Channel Prediction' : 'Channel Poll',
    color: isPrediction ? '#F59E0B' : '#38BDF8',
    badges: [],
    rawText: event.title,
    tokens: [{ type: 'text', value: event.title }],
    timestamp,
    source: 'system',
    kind: event.kind,
    highlightLabel: label,
    systemText: event.title,
    eventSubtitle: event.subtitle,
    eventStatus: event.eventStatus,
    pollChoices: event.pollChoices ? event.pollChoices.map((c) => ({ ...c })) : undefined,
  };
}
