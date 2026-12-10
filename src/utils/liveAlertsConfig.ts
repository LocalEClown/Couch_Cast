import type { LiveAlertsSettings } from '../types/twitch';

export const TWITCH_LOGIN_RE = /^[a-z0-9_]{1,40}$/;

export const LIVE_ALERT_DURATION_OPTIONS = [5, 8, 12, 15, 20, 0] as const;

export const DEFAULT_LIVE_ALERTS_SETTINGS: LiveAlertsSettings = {
  enabled: true,
  mutedLogins: [],
  doNotDisturb: false,
  pauseDuringFullscreenGame: true,
  notificationDurationSec: 12,
};

export function getDefaultLiveAlertsSettings(): LiveAlertsSettings {
  return {
    ...DEFAULT_LIVE_ALERTS_SETTINGS,
    mutedLogins: [],
  };
}

export function normalizeTwitchLogin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  return TWITCH_LOGIN_RE.test(cleaned) ? cleaned : null;
}

export function sanitizeLiveAlertDuration(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_LIVE_ALERTS_SETTINGS.notificationDurationSec;
  const rounded = Math.round(num);
  if (rounded <= 0) return 0;
  return Math.max(3, Math.min(60, rounded));
}

export function sanitizeLiveAlertsSettings(raw: unknown): LiveAlertsSettings {
  const defaults = getDefaultLiveAlertsSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const rec = raw as Record<string, unknown>;

  const mutedLogins = Array.isArray(rec.mutedLogins)
    ? Array.from(
        new Set(
          rec.mutedLogins
            .map((item) => normalizeTwitchLogin(item))
            .filter((item): item is string => Boolean(item))
        )
      ).slice(0, 100)
    : [];

  return {
    enabled: typeof rec.enabled === 'boolean' ? rec.enabled : defaults.enabled,
    mutedLogins,
    doNotDisturb:
      typeof rec.doNotDisturb === 'boolean' ? rec.doNotDisturb : defaults.doNotDisturb,
    pauseDuringFullscreenGame:
      typeof rec.pauseDuringFullscreenGame === 'boolean'
        ? rec.pauseDuringFullscreenGame
        : defaults.pauseDuringFullscreenGame,
    notificationDurationSec:
      rec.notificationDurationSec !== undefined
        ? sanitizeLiveAlertDuration(rec.notificationDurationSec)
        : defaults.notificationDurationSec,
  };
}

/**
 * Returns the exact list of pinned streamer logins that should be watched
 * based on the current pinned list and live-alerts mute/master settings.
 */
export function resolveMonitoredPinnedLogins(
  pinnedLogins: ReadonlyArray<string>,
  settings: LiveAlertsSettings
): string[] {
  if (!settings.enabled) return [];
  const muted = new Set(
    settings.mutedLogins
      .map((item) => normalizeTwitchLogin(item))
      .filter((item): item is string => Boolean(item))
  );
  return Array.from(
    new Set(
      pinnedLogins
        .map((item) => normalizeTwitchLogin(item))
        .filter((item): item is string => item !== null && !muted.has(item))
    )
  );
}

/**
 * Toggles mute state for a single pinned streamer in live alerts settings.
 */
export function toggleLiveAlertMutedLogin(
  settings: LiveAlertsSettings,
  rawLogin: string
): LiveAlertsSettings {
  const login = normalizeTwitchLogin(rawLogin);
  if (!login) return settings;
  const exists = settings.mutedLogins.includes(login);
  return {
    ...settings,
    mutedLogins: exists
      ? settings.mutedLogins.filter((item) => item !== login)
      : [...settings.mutedLogins, login],
  };
}

/**
 * Formats notification duration in seconds for 10-foot UI display.
 */
export function formatLiveAlertDurationLabel(seconds: number): string {
  if (seconds <= 0) return 'Until dismissed';
  return `${seconds}s`;
}

/**
 * Builds a validated couchcast:// deep-link URI for launching directly into a streamer.
 */
export function buildCouchCastWatchUri(rawLogin: string): string | null {
  const login = normalizeTwitchLogin(rawLogin);
  if (!login) return null;
  return `couchcast://watch/${login}`;
}

/**
 * Strictly extracts a Twitch channel login from a CouchCast deep link, CLI argument,
 * or browser query string. Rejects unsafe characters, paths, or foreign schemes.
 */
export function parseCouchCastWatchTarget(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200) return null;

  // CLI flag form: --watch=streamer or --channel=streamer
  if (trimmed.startsWith('--watch=')) {
    return normalizeTwitchLogin(trimmed.slice('--watch='.length));
  }
  if (trimmed.startsWith('--channel=')) {
    return normalizeTwitchLogin(trimmed.slice('--channel='.length));
  }

  // Deep-link URI form: couchcast://watch/<login> or couchcast://<login>
  if (/^couchcast:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol.toLowerCase() !== 'couchcast:') return null;
      const host = parsed.hostname.toLowerCase();
      const segments = parsed.pathname
        .split('/')
        .map((seg) => seg.trim())
        .filter(Boolean);

      if (host === 'watch' || host === 'channel' || host === 'stream') {
        if (segments.length === 1) {
          return normalizeTwitchLogin(segments[0]);
        }
        return null;
      }

      if (segments.length === 0) {
        return normalizeTwitchLogin(host);
      }
      return null;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Scans an argv array safely for either `--watch=<login>`, `--watch <login>`,
 * or a `couchcast://watch/<login>` deep link.
 */
export function extractWatchLoginFromArgv(argv: ReadonlyArray<string>): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== 'string') continue;
    const direct = parseCouchCastWatchTarget(arg);
    if (direct) return direct;
    if ((arg === '--watch' || arg === '--channel') && i + 1 < argv.length) {
      const next = normalizeTwitchLogin(argv[i + 1]);
      if (next) return next;
    }
  }
  return null;
}

/**
 * Pure offline -> live transition detector used by the background watcher.
 * On first check (startup), silently records already-live channels without emitting alerts.
 */
export function computeNewlyLiveTransitions(params: {
  watchedLogins: ReadonlyArray<string>;
  previousLiveSet: ReadonlySet<string>;
  currentLiveSet: ReadonlySet<string>;
  isInitialSync: boolean;
}): {
  newlyLive: string[];
  nextLiveSet: Set<string>;
} {
  const watchedSet = new Set(
    params.watchedLogins
      .map((l) => normalizeTwitchLogin(l))
      .filter((l): l is string => Boolean(l))
  );

  const nextLiveSet = new Set<string>();
  const newlyLive: string[] = [];

  for (const login of watchedSet) {
    const isNowLive = params.currentLiveSet.has(login);
    if (isNowLive) {
      nextLiveSet.add(login);
      if (!params.isInitialSync && !params.previousLiveSet.has(login)) {
        newlyLive.push(login);
      }
    }
  }

  return { newlyLive, nextLiveSet };
}
