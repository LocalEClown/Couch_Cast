import { CURATED_CHANNELS, createCustomChannel } from '../data/channels';
import type {
  ChatOverlaySettings,
  LiveAlertsSettings,
  SidebarSettings,
  StreamChannel,
  VideoPreviewSettings,
  VideoQuality,
} from '../types/twitch';
import { clampChatDelaySeconds } from './chatDelayQueue';
import {
  getDefaultChatNotificationSettings,
  sanitizeChatNotificationSettings,
} from './chatNotifications';
import {
  MAX_OVERLAY_WIDTH_PCT,
  MIN_OVERLAY_WIDTH_PCT,
} from './chatOverlayGeometry';
import { logOperationError } from './errorLogger';
import {
  getDefaultGamepadBindings,
  sanitizeGamepadBindings,
  type GamepadBindingsConfig,
} from './gamepadBindings';

import {
  sanitizePipPosition,
  type PipPosition,
} from './pipGeometry';
import {
  getDefaultLiveAlertsSettings,
  sanitizeLiveAlertsSettings,
} from './liveAlertsConfig';

export const MAX_PINNED_CHANNELS = 3;

export const LOCAL_STORAGE_KEYS = {
  user: 'couchcast.user.v1',
  authMode: 'couchcast.authMode.v1',
  sessionToken: 'couchcast.sessionToken.v1',
  followed: 'couchcast.followed.v1',
  pinned: 'couchcast.pinned.v1',
  hidden: 'couchcast.hidden.v1',
  chatSettings: 'couchcast.chatSettings.v1',
  quality: 'couchcast.quality.v1',
  videoPreview: 'couchcast.videoPreview.v1',
  sidebar: 'couchcast.sidebar.v1',
  playerVolume: 'couchcast.playerVolume.v1',
  playerMuted: 'couchcast.playerMuted.v1',
  gamepadBindings: 'couchcast.gamepadBindings.v1',
  lowLatencyMode: 'couchcast.lowLatencyMode.v1',
  showVideoStats: 'couchcast.showVideoStats.v1',
  pipPosition: 'couchcast.pipPosition.v1',
  liveAlerts: 'couchcast.liveAlerts.v1',
} as const;

export const MIN_STREAM_OFFSET_PCT = -35;
export const MAX_STREAM_OFFSET_PCT = 35;

export function clampStreamOffsetPercent(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(MIN_STREAM_OFFSET_PCT, Math.min(MAX_STREAM_OFFSET_PCT, Math.round(num)));
}

export const DEFAULT_CHAT_SETTINGS: ChatOverlaySettings = {
  mode: 'overlay',
  opacity: 65,
  fontSize: 'large',
  showTimestamps: false,
  enableBttvGlobal: true,
  enableBttvChannel: true,
  widthPercent: 28,
  overlayXPercent: null,
  overlayYPercent: null,
  overlayHeightPercent: null,
  streamOffsetPercent: 0,
  chatDelaySeconds: 0,
  notifications: getDefaultChatNotificationSettings(),
};

export const DEFAULT_VIDEO_PREVIEW: VideoPreviewSettings = {
  enabled: true,
  quality: '360p',
};

export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 420;
export const DEFAULT_SIDEBAR_WIDTH = 280;

export function clampSidebarWidth(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(num)));
}

export const DEFAULT_SIDEBAR_SETTINGS: SidebarSettings = {
  showSidebar: true,
  minimized: false,
  showPinned: true,
  showSuggestions: true,
  widthPx: DEFAULT_SIDEBAR_WIDTH,
};

export const DEFAULT_FOLLOWED_LOGINS = ['esl_cs', 'monstercat'];
export const FEATURED_SUGGESTED_LOGINS = ['localeclown'] as const;

export interface LocalAccountSnapshot {
  user: string | null;
  authMode: 'anonymous' | 'local' | 'oauth';
  sessionToken: string | null;
  followedLogins: string[];
  pinnedLogins: string[];
  hiddenLogins: string[];
  chatSettings: ChatOverlaySettings;
  quality: VideoQuality;
  videoPreview: VideoPreviewSettings;
  sidebarSettings: SidebarSettings;
  playerVolume?: number;
  playerMuted?: boolean;
  gamepadBindings?: GamepadBindingsConfig;
  lowLatencyMode?: boolean;
  showVideoStats?: boolean;
  pipPosition?: PipPosition | null;
  liveAlerts?: LiveAlertsSettings;
}

export function clampPlayerVolume(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 80;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function getDefaultLocalSnapshot(): LocalAccountSnapshot {
  return {
    user: null,
    authMode: 'anonymous',
    sessionToken: null,
    followedLogins: [...DEFAULT_FOLLOWED_LOGINS],
    pinnedLogins: [],
    hiddenLogins: [],
    chatSettings: { ...DEFAULT_CHAT_SETTINGS },
    quality: '1080p60',
    videoPreview: { ...DEFAULT_VIDEO_PREVIEW },
    sidebarSettings: { ...DEFAULT_SIDEBAR_SETTINGS },
    playerVolume: 80,
    playerMuted: false,
    gamepadBindings: getDefaultGamepadBindings(),
    lowLatencyMode: true,
    showVideoStats: false,
    pipPosition: null,
    liveAlerts: getDefaultLiveAlertsSettings(),
  };
}

/**
 * Validates and normalizes an untrusted snapshot object (from disk or HTTP JSON)
 * into a safe, strongly typed LocalAccountSnapshot.
 */
export function sanitizeLocalAccountSnapshot(raw: unknown): LocalAccountSnapshot {
  const defaults = getDefaultLocalSnapshot();
  if (!raw || typeof raw !== 'object') return defaults;
  const rec = raw as Record<string, unknown>;

  const rawUser = typeof rec.user === 'string' ? rec.user.trim() : '';
  const validUser = rawUser && /^[a-z0-9_]{2,25}$/i.test(rawUser) ? rawUser.toLowerCase() : null;

  const authMode: 'anonymous' | 'local' | 'oauth' =
    rec.authMode === 'local' || rec.authMode === 'oauth'
      ? rec.authMode
      : validUser
        ? 'local'
        : 'anonymous';

  const rawToken = typeof rec.sessionToken === 'string' ? rec.sessionToken.trim() : '';
  const sessionToken = rawToken.length >= 8 && rawToken.length <= 256 ? rawToken : null;

  const cleanLogins = (list: unknown, fallback: string[], maxCount?: number): string[] => {
    if (!Array.isArray(list)) return fallback;
    const deduped = Array.from(
      new Set(
        list
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim().toLowerCase())
          .filter((item) => /^[a-z0-9_]{1,40}$/.test(item))
      )
    );
    return typeof maxCount === 'number' ? deduped.slice(0, maxCount) : deduped.slice(0, 500);
  };

  const followedLogins = cleanLogins(rec.followedLogins, [...DEFAULT_FOLLOWED_LOGINS]);
  const pinnedLogins = cleanLogins(rec.pinnedLogins, [], MAX_PINNED_CHANNELS);
  const hiddenLogins = cleanLogins(rec.hiddenLogins, []);

  const rawChat =
    rec.chatSettings && typeof rec.chatSettings === 'object'
      ? (rec.chatSettings as Partial<ChatOverlaySettings>)
      : {};
  const validMode =
    rawChat.mode === 'overlay' ||
    rawChat.mode === 'docked' ||
    rawChat.mode === 'fullscreen-docked' ||
    rawChat.mode === 'hidden'
      ? rawChat.mode
      : DEFAULT_CHAT_SETTINGS.mode;
  const validFontSize =
    rawChat.fontSize === 'large' ||
    rawChat.fontSize === 'standard' ||
    rawChat.fontSize === 'compact'
      ? rawChat.fontSize
      : DEFAULT_CHAT_SETTINGS.fontSize;
  const validOpacity =
    typeof rawChat.opacity === 'number' && Number.isFinite(rawChat.opacity)
      ? Math.max(20, Math.min(95, Math.round(rawChat.opacity)))
      : DEFAULT_CHAT_SETTINGS.opacity;

  const chatSettings: ChatOverlaySettings = {
    mode: validMode,
    opacity: validOpacity,
    fontSize: validFontSize,
    showTimestamps:
      typeof rawChat.showTimestamps === 'boolean'
        ? rawChat.showTimestamps
        : DEFAULT_CHAT_SETTINGS.showTimestamps,
    enableBttvGlobal:
      typeof rawChat.enableBttvGlobal === 'boolean'
        ? rawChat.enableBttvGlobal
        : DEFAULT_CHAT_SETTINGS.enableBttvGlobal,
    enableBttvChannel:
      typeof rawChat.enableBttvChannel === 'boolean'
        ? rawChat.enableBttvChannel
        : DEFAULT_CHAT_SETTINGS.enableBttvChannel,
    widthPercent:
      typeof rawChat.widthPercent === 'number' && Number.isFinite(rawChat.widthPercent)
        ? Math.max(MIN_OVERLAY_WIDTH_PCT, Math.min(MAX_OVERLAY_WIDTH_PCT, rawChat.widthPercent))
        : DEFAULT_CHAT_SETTINGS.widthPercent,
    overlayXPercent:
      typeof rawChat.overlayXPercent === 'number' && Number.isFinite(rawChat.overlayXPercent)
        ? Math.max(0, Math.min(100, rawChat.overlayXPercent))
        : null,
    overlayYPercent:
      typeof rawChat.overlayYPercent === 'number' && Number.isFinite(rawChat.overlayYPercent)
        ? Math.max(0, Math.min(100, rawChat.overlayYPercent))
        : null,
    overlayHeightPercent:
      typeof rawChat.overlayHeightPercent === 'number' &&
      Number.isFinite(rawChat.overlayHeightPercent)
        ? Math.max(20, Math.min(100, rawChat.overlayHeightPercent))
        : null,
    streamOffsetPercent: clampStreamOffsetPercent(rawChat.streamOffsetPercent),
    chatDelaySeconds: clampChatDelaySeconds(rawChat.chatDelaySeconds),
    notifications: sanitizeChatNotificationSettings(rawChat.notifications),
  };

  const quality: VideoQuality =
    rec.quality === '1080p60' ||
    rec.quality === '1080p30' ||
    rec.quality === '720p60' ||
    rec.quality === '480p' ||
    rec.quality === '360p' ||
    rec.quality === 'auto'
      ? rec.quality
      : '1080p60';

  const rawPreview =
    rec.videoPreview && typeof rec.videoPreview === 'object'
      ? (rec.videoPreview as Partial<VideoPreviewSettings>)
      : {};
  const videoPreview: VideoPreviewSettings = {
    enabled:
      typeof rawPreview.enabled === 'boolean' ? rawPreview.enabled : DEFAULT_VIDEO_PREVIEW.enabled,
    quality: rawPreview.quality === '480p' ? '480p' : '360p',
  };

  const rawSidebar =
    rec.sidebarSettings && typeof rec.sidebarSettings === 'object'
      ? (rec.sidebarSettings as Partial<SidebarSettings>)
      : {};
  const sidebarSettings: SidebarSettings = {
    showSidebar:
      typeof rawSidebar.showSidebar === 'boolean'
        ? rawSidebar.showSidebar
        : DEFAULT_SIDEBAR_SETTINGS.showSidebar,
    minimized:
      typeof rawSidebar.minimized === 'boolean'
        ? rawSidebar.minimized
        : DEFAULT_SIDEBAR_SETTINGS.minimized,
    showPinned:
      typeof rawSidebar.showPinned === 'boolean'
        ? rawSidebar.showPinned
        : DEFAULT_SIDEBAR_SETTINGS.showPinned,
    showSuggestions:
      typeof rawSidebar.showSuggestions === 'boolean'
        ? rawSidebar.showSuggestions
        : DEFAULT_SIDEBAR_SETTINGS.showSuggestions,
    widthPx: clampSidebarWidth(rawSidebar.widthPx),
  };

  const playerVolume =
    rec.playerVolume !== undefined ? clampPlayerVolume(rec.playerVolume) : 80;
  const playerMuted = typeof rec.playerMuted === 'boolean' ? rec.playerMuted : false;
  const gamepadBindings = sanitizeGamepadBindings(rec.gamepadBindings);
  const lowLatencyMode = typeof rec.lowLatencyMode === 'boolean' ? rec.lowLatencyMode : true;
  const showVideoStats = typeof rec.showVideoStats === 'boolean' ? rec.showVideoStats : false;
  const pipPosition = sanitizePipPosition(rec.pipPosition);
  const liveAlerts = sanitizeLiveAlertsSettings(rec.liveAlerts);

  return {
    user: validUser,
    authMode,
    sessionToken,
    followedLogins,
    pinnedLogins,
    hiddenLogins,
    chatSettings,
    quality,
    videoPreview,
    sidebarSettings,
    playerVolume,
    playerMuted,
    gamepadBindings,
    lowLatencyMode,
    showVideoStats,
    pipPosition,
    liveAlerts,
  };
}

export function toggleHiddenLogin(
  currentHidden: ReadonlyArray<string>,
  rawLogin: string
): { hidden: string[]; hiddenNow: boolean } {
  const login = rawLogin.trim().toLowerCase();
  if (!login) {
    return { hidden: [...currentHidden], hiddenNow: false };
  }
  const normalized = currentHidden.map((item) => item.toLowerCase());
  if (normalized.includes(login)) {
    return {
      hidden: normalized.filter((item) => item !== login),
      hiddenNow: false,
    };
  }
  return {
    hidden: [...normalized, login],
    hiddenNow: true,
  };
}

export function togglePinnedLogin(
  currentPinned: ReadonlyArray<string>,
  rawLogin: string
): { pinned: string[]; limitReached: boolean; added: boolean } {
  const login = rawLogin.trim().toLowerCase();
  if (!login) {
    return { pinned: [...currentPinned], limitReached: false, added: false };
  }
  const normalized = Array.from(
    new Set(currentPinned.map((item) => item.trim().toLowerCase()).filter(Boolean))
  );
  if (normalized.includes(login)) {
    return {
      pinned: normalized.filter((item) => item !== login),
      limitReached: false,
      added: false,
    };
  }
  if (normalized.length >= MAX_PINNED_CHANNELS) {
    return {
      pinned: normalized,
      limitReached: true,
      added: false,
    };
  }
  return {
    pinned: [...normalized, login],
    limitReached: false,
    added: true,
  };
}

export function partitionSidebarChannels(params: {
  pinnedLogins: ReadonlyArray<string>;
  followedChannels: ReadonlyArray<StreamChannel>;
  directoryChannels: ReadonlyArray<StreamChannel>;
  followedStatusMap: Record<string, StreamChannel>;
  showPinned: boolean;
  hiddenLogins?: ReadonlyArray<string>;
}): {
  pinned: StreamChannel[];
  followedLive: StreamChannel[];
  suggestions: StreamChannel[];
} {
  const {
    pinnedLogins,
    followedChannels,
    directoryChannels,
    followedStatusMap,
    showPinned,
    hiddenLogins = [],
  } = params;

  const resolveChannel = (login: string): StreamChannel => {
    const clean = login.toLowerCase();
    const inFollowed = followedChannels.find((c) => c.login.toLowerCase() === clean);
    if (inFollowed) return inFollowed;
    if (followedStatusMap[clean]) return followedStatusMap[clean];
    const inDir = directoryChannels.find((c) => c.login.toLowerCase() === clean);
    if (inDir) return { ...inDir, isLive: true };
    const inCurated = CURATED_CHANNELS.find((c) => c.login.toLowerCase() === clean);
    if (inCurated) return inCurated;
    return createCustomChannel(clean);
  };

  const pinned = showPinned
    ? pinnedLogins.slice(0, MAX_PINNED_CHANNELS).map(resolveChannel)
    : [];
  const pinnedSet = new Set(pinned.map((c) => c.login.toLowerCase()));

  const followedLive = followedChannels.filter(
    (c) => c.isLive !== false && !pinnedSet.has(c.login.toLowerCase())
  );
  const followedSet = new Set(followedChannels.map((c) => c.login.toLowerCase()));
  const hiddenSet = new Set(hiddenLogins.map((h) => h.toLowerCase()));
  const featuredSuggestedSet = new Set<string>(FEATURED_SUGGESTED_LOGINS);

  const eligibleSuggestions = directoryChannels.filter((c) => {
    const clean = c.login.toLowerCase();
    return (
      c.isLive !== false &&
      !followedSet.has(clean) &&
      !pinnedSet.has(clean) &&
      !hiddenSet.has(clean)
    );
  });
  const featuredSuggestions = eligibleSuggestions.filter((c) =>
    featuredSuggestedSet.has(c.login.toLowerCase())
  );
  const generalSuggestions = eligibleSuggestions.filter(
    (c) => !featuredSuggestedSet.has(c.login.toLowerCase())
  );

  const suggestions = [...featuredSuggestions, ...generalSuggestions].slice(0, 4);

  return { pinned, followedLive, suggestions };
}

function getSafeStorage(explicit?: Storage | null): Storage | null {
  if (explicit) return explicit;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

/**
 * Loads saved CouchCast account and preferences from persistent storage.
 * Chat overlay settings, stream offset, quality, and sidebar configurations are always preserved.
 */
export function loadLocalAccountSnapshot(explicitStorage?: Storage | null): LocalAccountSnapshot {
  const defaults = getDefaultLocalSnapshot();
  const storage = getSafeStorage(explicitStorage);
  if (!storage) return defaults;

  try {
    const rawUser = storage.getItem(LOCAL_STORAGE_KEYS.user);
    const validUser =
      rawUser && /^[a-z0-9_]{2,25}$/i.test(rawUser.trim()) ? rawUser.trim().toLowerCase() : null;

    const rawAuthMode = storage.getItem(LOCAL_STORAGE_KEYS.authMode);
    const authMode: 'anonymous' | 'local' | 'oauth' =
      rawAuthMode === 'local' || rawAuthMode === 'oauth'
        ? rawAuthMode
        : validUser
          ? 'local'
          : 'anonymous';

    const rawToken = storage.getItem(LOCAL_STORAGE_KEYS.sessionToken);
    const sessionToken = rawToken && rawToken.trim().length >= 8 ? rawToken.trim() : null;

    let followedLogins = [...DEFAULT_FOLLOWED_LOGINS];
    const rawFollowed = storage.getItem(LOCAL_STORAGE_KEYS.followed);
    if (rawFollowed) {
      const parsed = JSON.parse(rawFollowed);
      if (Array.isArray(parsed)) {
        followedLogins = Array.from(
          new Set(
            parsed
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim().toLowerCase())
              .filter(Boolean)
          )
        );
      }
    }

    let pinnedLogins: string[] = [];
    const rawPinned = storage.getItem(LOCAL_STORAGE_KEYS.pinned);
    if (rawPinned) {
      const parsed = JSON.parse(rawPinned);
      if (Array.isArray(parsed)) {
        pinnedLogins = Array.from(
          new Set(
            parsed
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim().toLowerCase())
              .filter(Boolean)
          )
        ).slice(0, MAX_PINNED_CHANNELS);
      }
    }

    let hiddenLogins: string[] = [];
    const rawHidden = storage.getItem(LOCAL_STORAGE_KEYS.hidden);
    if (rawHidden) {
      const parsed = JSON.parse(rawHidden);
      if (Array.isArray(parsed)) {
        hiddenLogins = Array.from(
          new Set(
            parsed
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim().toLowerCase())
              .filter(Boolean)
          )
        );
      }
    }

    let chatSettings = { ...DEFAULT_CHAT_SETTINGS };
    const rawChat = storage.getItem(LOCAL_STORAGE_KEYS.chatSettings);
    if (rawChat) {
      const parsed = JSON.parse(rawChat) as Partial<ChatOverlaySettings>;
      const validMode =
        parsed.mode === 'overlay' ||
        parsed.mode === 'docked' ||
        parsed.mode === 'fullscreen-docked' ||
        parsed.mode === 'hidden'
          ? parsed.mode
          : DEFAULT_CHAT_SETTINGS.mode;
      chatSettings = {
        ...DEFAULT_CHAT_SETTINGS,
        ...parsed,
        mode: validMode,
        widthPercent:
          typeof parsed.widthPercent === 'number' && Number.isFinite(parsed.widthPercent)
            ? Math.max(MIN_OVERLAY_WIDTH_PCT, Math.min(MAX_OVERLAY_WIDTH_PCT, parsed.widthPercent))
            : DEFAULT_CHAT_SETTINGS.widthPercent,
        overlayXPercent:
          typeof parsed.overlayXPercent === 'number' && Number.isFinite(parsed.overlayXPercent)
            ? parsed.overlayXPercent
            : null,
        overlayYPercent:
          typeof parsed.overlayYPercent === 'number' && Number.isFinite(parsed.overlayYPercent)
            ? parsed.overlayYPercent
            : null,
        overlayHeightPercent:
          typeof parsed.overlayHeightPercent === 'number' &&
          Number.isFinite(parsed.overlayHeightPercent)
            ? parsed.overlayHeightPercent
            : null,
        streamOffsetPercent: clampStreamOffsetPercent(parsed.streamOffsetPercent),
        chatDelaySeconds: clampChatDelaySeconds(parsed.chatDelaySeconds),
        notifications: sanitizeChatNotificationSettings(parsed.notifications),
      };
    }

    let quality: VideoQuality = '1080p60';
    const rawQuality = storage.getItem(LOCAL_STORAGE_KEYS.quality);
    if (
      rawQuality === '1080p60' ||
      rawQuality === '1080p30' ||
      rawQuality === '720p60' ||
      rawQuality === '480p' ||
      rawQuality === '360p' ||
      rawQuality === 'auto'
    ) {
      quality = rawQuality;
    }

    let videoPreview = { ...DEFAULT_VIDEO_PREVIEW };
    const rawPreview = storage.getItem(LOCAL_STORAGE_KEYS.videoPreview);
    if (rawPreview) {
      const parsed = JSON.parse(rawPreview) as Partial<VideoPreviewSettings>;
      videoPreview = {
        enabled:
          typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_VIDEO_PREVIEW.enabled,
        quality: parsed.quality === '480p' ? '480p' : '360p',
      };
    }

    let sidebarSettings = { ...DEFAULT_SIDEBAR_SETTINGS };
    const rawSidebar = storage.getItem(LOCAL_STORAGE_KEYS.sidebar);
    if (rawSidebar) {
      const parsed = JSON.parse(rawSidebar) as Partial<SidebarSettings>;
      sidebarSettings = {
        showSidebar:
          typeof parsed.showSidebar === 'boolean'
            ? parsed.showSidebar
            : DEFAULT_SIDEBAR_SETTINGS.showSidebar,
        minimized:
          typeof parsed.minimized === 'boolean'
            ? parsed.minimized
            : DEFAULT_SIDEBAR_SETTINGS.minimized,
        showPinned:
          typeof parsed.showPinned === 'boolean'
            ? parsed.showPinned
            : DEFAULT_SIDEBAR_SETTINGS.showPinned,
        showSuggestions:
          typeof parsed.showSuggestions === 'boolean'
            ? parsed.showSuggestions
            : DEFAULT_SIDEBAR_SETTINGS.showSuggestions,
        widthPx: clampSidebarWidth(parsed.widthPx),
      };
    }

    const rawVol = storage.getItem(LOCAL_STORAGE_KEYS.playerVolume);
    const playerVolume = rawVol !== null ? clampPlayerVolume(Number(rawVol)) : 80;
    const rawMuted = storage.getItem(LOCAL_STORAGE_KEYS.playerMuted);
    const playerMuted = rawMuted === 'true';
    let gamepadBindings = getDefaultGamepadBindings();
    const rawBindings = storage.getItem(LOCAL_STORAGE_KEYS.gamepadBindings);
    if (rawBindings) {
      gamepadBindings = sanitizeGamepadBindings(JSON.parse(rawBindings));
    }
    const rawLowLatency = storage.getItem(LOCAL_STORAGE_KEYS.lowLatencyMode);
    const lowLatencyMode = rawLowLatency === null ? true : rawLowLatency !== 'false';
    const rawVideoStats = storage.getItem(LOCAL_STORAGE_KEYS.showVideoStats);
    const showVideoStats = rawVideoStats === 'true';
    let pipPosition: PipPosition | null = null;
    const rawPipPosition = storage.getItem(LOCAL_STORAGE_KEYS.pipPosition);
    if (rawPipPosition) {
      pipPosition = sanitizePipPosition(JSON.parse(rawPipPosition));
    }
    let liveAlerts = getDefaultLiveAlertsSettings();
    const rawLiveAlerts = storage.getItem(LOCAL_STORAGE_KEYS.liveAlerts);
    if (rawLiveAlerts) {
      liveAlerts = sanitizeLiveAlertsSettings(JSON.parse(rawLiveAlerts));
    }

    return {
      user: validUser,
      authMode,
      sessionToken,
      followedLogins,
      pinnedLogins,
      hiddenLogins,
      chatSettings,
      quality,
      videoPreview,
      sidebarSettings,
      playerVolume,
      playerMuted,
      gamepadBindings,
      lowLatencyMode,
      showVideoStats,
      pipPosition,
      liveAlerts,
    };
  } catch (error: unknown) {
    logOperationError('storage.loadLocalAccountSnapshot', error);
    return defaults;
  }
}

/**
 * Saves CouchCast account state, overlay layout, and playback preferences.
 */
export function saveLocalAccountSnapshot(
  snapshot: LocalAccountSnapshot,
  explicitStorage?: Storage | null
): void {
  const storage = getSafeStorage(explicitStorage);
  if (!storage) return;

  try {
    if (snapshot.user) {
      storage.setItem(LOCAL_STORAGE_KEYS.user, snapshot.user);
    } else {
      storage.removeItem(LOCAL_STORAGE_KEYS.user);
    }

    if (snapshot.authMode) {
      storage.setItem(LOCAL_STORAGE_KEYS.authMode, snapshot.authMode);
    } else {
      storage.removeItem(LOCAL_STORAGE_KEYS.authMode);
    }

    if (snapshot.sessionToken) {
      storage.setItem(LOCAL_STORAGE_KEYS.sessionToken, snapshot.sessionToken);
    } else {
      storage.removeItem(LOCAL_STORAGE_KEYS.sessionToken);
    }

    storage.setItem(LOCAL_STORAGE_KEYS.followed, JSON.stringify(snapshot.followedLogins));
    storage.setItem(
      LOCAL_STORAGE_KEYS.pinned,
      JSON.stringify(snapshot.pinnedLogins.slice(0, MAX_PINNED_CHANNELS))
    );
    storage.setItem(
      LOCAL_STORAGE_KEYS.hidden,
      JSON.stringify(Array.from(new Set(snapshot.hiddenLogins.map((h) => h.toLowerCase()))))
    );
    storage.setItem(LOCAL_STORAGE_KEYS.chatSettings, JSON.stringify(snapshot.chatSettings));
    storage.setItem(LOCAL_STORAGE_KEYS.quality, snapshot.quality);
    storage.setItem(LOCAL_STORAGE_KEYS.videoPreview, JSON.stringify(snapshot.videoPreview));
    storage.setItem(LOCAL_STORAGE_KEYS.sidebar, JSON.stringify(snapshot.sidebarSettings));
    if (snapshot.playerVolume !== undefined) {
      storage.setItem(
        LOCAL_STORAGE_KEYS.playerVolume,
        String(clampPlayerVolume(snapshot.playerVolume))
      );
    }
    if (snapshot.playerMuted !== undefined) {
      storage.setItem(LOCAL_STORAGE_KEYS.playerMuted, snapshot.playerMuted ? 'true' : 'false');
    }
    if (snapshot.gamepadBindings) {
      storage.setItem(
        LOCAL_STORAGE_KEYS.gamepadBindings,
        JSON.stringify(sanitizeGamepadBindings(snapshot.gamepadBindings))
      );
    }
    if (snapshot.lowLatencyMode !== undefined) {
      storage.setItem(
        LOCAL_STORAGE_KEYS.lowLatencyMode,
        snapshot.lowLatencyMode ? 'true' : 'false'
      );
    }
    if (snapshot.showVideoStats !== undefined) {
      storage.setItem(
        LOCAL_STORAGE_KEYS.showVideoStats,
        snapshot.showVideoStats ? 'true' : 'false'
      );
    }
    const cleanPip = sanitizePipPosition(snapshot.pipPosition);
    if (cleanPip) {
      storage.setItem(LOCAL_STORAGE_KEYS.pipPosition, JSON.stringify(cleanPip));
    } else {
      storage.removeItem(LOCAL_STORAGE_KEYS.pipPosition);
    }
    if (snapshot.liveAlerts) {
      storage.setItem(
        LOCAL_STORAGE_KEYS.liveAlerts,
        JSON.stringify(sanitizeLiveAlertsSettings(snapshot.liveAlerts))
      );
    }
  } catch (error: unknown) {
    logOperationError('storage.saveLocalAccountSnapshot', error);
  }
}

export function clearAllCouchCastStorage(explicitStorage?: Storage | null): void {
  const storage = getSafeStorage(explicitStorage);
  if (!storage) return;
  try {
    for (const key of Object.values(LOCAL_STORAGE_KEYS)) {
      storage.removeItem(key);
    }
  } catch (error: unknown) {
    logOperationError('storage.clearAllCouchCastStorage', error);
  }
}
