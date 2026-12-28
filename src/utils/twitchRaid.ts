export interface OutgoingRaidTarget {
  fromLogin: string;
  toLogin: string;
  toDisplayName: string;
  toUserId?: string | null;
  viewerCount?: number | null;
  source: 'eventsub' | 'hermes';
  triggeredAt: number;
}

const VALID_TWITCH_LOGIN_RE = /^[a-z0-9_]{2,25}$/;

export function normalizeRaidLogin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/^@+/, '').toLowerCase();
  return VALID_TWITCH_LOGIN_RE.test(clean) ? clean : null;
}

function asPositiveIntOrNull(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

/**
 * Parses an official Twitch EventSub WebSocket `channel.raid` notification
 * for outgoing raids from `expectedFromLogin`.
 */
export function parseEventSubRaidNotification(
  payload: unknown,
  expectedFromLogin: string,
  nowMs = Date.now()
): OutgoingRaidTarget | null {
  if (!payload || typeof payload !== 'object') return null;
  const expectedFrom = normalizeRaidLogin(expectedFromLogin);
  if (!expectedFrom) return null;

  const root = payload as {
    metadata?: { message_type?: unknown; subscription_type?: unknown };
    payload?: {
      event?: {
        from_broadcaster_user_login?: unknown;
        to_broadcaster_user_id?: unknown;
        to_broadcaster_user_login?: unknown;
        to_broadcaster_user_name?: unknown;
        viewer_count?: unknown;
      };
    };
  };

  if (
    root.metadata?.message_type !== 'notification' ||
    root.metadata?.subscription_type !== 'channel.raid'
  ) {
    return null;
  }

  const event = root.payload?.event;
  if (!event || typeof event !== 'object') return null;

  const fromLogin = normalizeRaidLogin(event.from_broadcaster_user_login);
  const toLogin = normalizeRaidLogin(event.to_broadcaster_user_login);
  if (!fromLogin || !toLogin) return null;
  if (fromLogin !== expectedFrom || toLogin === fromLogin) return null;

  const displayName =
    typeof event.to_broadcaster_user_name === 'string' && event.to_broadcaster_user_name.trim()
      ? event.to_broadcaster_user_name.trim()
      : toLogin;

  return {
    fromLogin,
    toLogin,
    toDisplayName: displayName,
    toUserId:
      typeof event.to_broadcaster_user_id === 'string' && event.to_broadcaster_user_id.trim()
        ? event.to_broadcaster_user_id.trim()
        : null,
    viewerCount: asPositiveIntOrNull(event.viewer_count),
    source: 'eventsub',
    triggeredAt: nowMs,
  };
}

/**
 * Parses a Twitch Hermes WebSocket `raid.<channelId>` notification frame.
 * Only triggers when `type === 'raid_go_v2'` (actual raid launch), ignoring
 * countdown updates (`raid_update_v2`) and cancellations (`raid_cancel_v2`).
 */
export function parseHermesRaidMessage(
  payload: unknown,
  expectedFromLogin: string,
  nowMs = Date.now()
): OutgoingRaidTarget | null {
  if (!payload || typeof payload !== 'object') return null;
  const expectedFrom = normalizeRaidLogin(expectedFromLogin);
  if (!expectedFrom) return null;

  const root = payload as {
    type?: unknown;
    notification?: {
      type?: unknown;
      pubsub?: unknown;
    };
    data?: {
      topic?: unknown;
      message?: unknown;
    };
  };

  let rawMessage: unknown = null;
  if (root.type === 'notification' && root.notification?.type === 'pubsub') {
    rawMessage = root.notification.pubsub;
  } else if (root.type === 'MESSAGE' && root.data?.message) {
    rawMessage = root.data.message;
  } else {
    return null;
  }

  let inner: Record<string, unknown> | null = null;
  if (typeof rawMessage === 'string') {
    try {
      const parsed = JSON.parse(rawMessage) as unknown;
      if (parsed && typeof parsed === 'object') {
        inner = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (rawMessage && typeof rawMessage === 'object') {
    inner = rawMessage as Record<string, unknown>;
  }

  if (!inner || inner.type !== 'raid_go_v2') {
    return null;
  }

  const raid = inner.raid as
    | {
        target_id?: unknown;
        target_login?: unknown;
        target_display_name?: unknown;
        viewer_count?: unknown;
      }
    | undefined;
  if (!raid || typeof raid !== 'object') return null;

  const toLogin = normalizeRaidLogin(raid.target_login);
  if (!toLogin || toLogin === expectedFrom) return null;

  const displayName =
    typeof raid.target_display_name === 'string' && raid.target_display_name.trim()
      ? raid.target_display_name.trim()
      : toLogin;

  return {
    fromLogin: expectedFrom,
    toLogin,
    toDisplayName: displayName,
    toUserId:
      typeof raid.target_id === 'string' && raid.target_id.trim()
        ? raid.target_id.trim()
        : null,
    viewerCount: asPositiveIntOrNull(raid.viewer_count),
    source: 'hermes',
    triggeredAt: nowMs,
  };
}

/**
 * Builds the Twitch Hermes WebSocket subscribe payload for a channel's public raid topic.
 */
export function buildHermesRaidSubscribeFrame(
  channelId: string,
  requestId: string,
  subscriptionId: string,
  timestampIso = new Date().toISOString()
) {
  return {
    type: 'subscribe',
    id: requestId,
    timestamp: timestampIso,
    subscribe: {
      id: subscriptionId,
      type: 'pubsub',
      pubsub: {
        topic: `raid.${channelId.trim()}`,
      },
    },
  };
}

const RAID_DEDUPE_WINDOW_MS = 15_000;

/**
 * Deduplicates duplicate outgoing raid notifications (e.g. if both EventSub
 * and Hermes report the same raid transition within seconds).
 */
export function shouldFollowOutgoingRaid(
  target: OutgoingRaidTarget,
  lastFollowed: { fromLogin: string; toLogin: string; atMs: number } | null,
  nowMs = Date.now()
): boolean {
  if (!target.fromLogin || !target.toLogin || target.fromLogin === target.toLogin) {
    return false;
  }
  if (!lastFollowed) return true;
  if (
    lastFollowed.fromLogin === target.fromLogin &&
    lastFollowed.toLogin === target.toLogin &&
    nowMs - lastFollowed.atMs < RAID_DEDUPE_WINDOW_MS
  ) {
    return false;
  }
  return true;
}
