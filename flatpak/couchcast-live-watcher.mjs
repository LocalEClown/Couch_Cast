#!/usr/bin/env node
/**
 * CouchCast Lightweight Background Live Streamer Watcher
 *
 * Runs quietly as a standalone systemd --user service (~15-25 MB RAM idle).
 * - Watches ~/.config/couchcast/pinned-alerts.json for live edits (no restart needed)
 * - Polls Twitch Helix GET /helix/streams in ONE batched request every 60s
 * - Reuses CouchCast's existing Twitch OAuth session (~/.config/couchcast/auth-sessions.json)
 * - Skips already-live streamers on startup (no boot spam)
 * - Sends standard Freedesktop / KDE Plasma desktop notifications with click-to-watch
 * - Appends alerts atomically to ~/.config/couchcast/buildslate-alerts.json for BuildSlateOS
 */

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const POLL_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_FEED_ALERTS = 25;
const LOGIN_RE = /^[a-z0-9_]{1,40}$/;
const ALLOWED_AVATAR_HOST = 'static-cdn.jtvnw.net';

const XDG_CONFIG_HOME = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const XDG_CACHE_HOME = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');

const CONFIG_DIR = path.join(XDG_CONFIG_HOME, 'couchcast');
const PINNED_ALERTS_FILE = path.join(CONFIG_DIR, 'pinned-alerts.json');
const PREFERENCES_FILE = path.join(CONFIG_DIR, 'preferences.json');
const AUTH_SESSIONS_FILE = path.join(CONFIG_DIR, 'auth-sessions.json');
const STATUS_FILE = path.join(CONFIG_DIR, 'watcher-status.json');
const ALERTS_FEED_FILE = path.join(CONFIG_DIR, 'buildslate-alerts.json');
const GAME_ACTIVE_FLAG_FILE = path.join(CONFIG_DIR, 'game-active');
const AVATARS_DIR = path.join(XDG_CACHE_HOME, 'couchcast', 'avatars');

const GAME_PROCESS_PATTERNS = [
  /^gamescope$/i,
  /^reaper$/i,
  /^wine64-preloader$/i,
  /^wine-preloader$/i,
  /^wineserver$/i,
  /^pressure-vessel/i,
  /^retroarch$/i,
  /^rpcs3$/i,
  /^dolphin-emu$/i,
  /^pcsx2/i,
  /^yuzu$/i,
  /^ryujinx$/i,
];

function ensureDir(dirPath, mode = 0o700) {
  try {
    fs.mkdirSync(dirPath, { recursive: true, mode });
  } catch {
    // ignore mkdir errors
  }
}

function writeJsonAtomic(filePath, data, mode = 0o600) {
  ensureDir(path.dirname(filePath), 0o700);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, mode);
  } catch {
    // ignore chmod failures
  }
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeLogin(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  return LOGIN_RE.test(cleaned) ? cleaned : null;
}

function readClientIdFromEnvFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*TWITCH_CLIENT_ID\s*=\s*["']?([A-Za-z0-9]{15,40})["']?\s*$/);
      if (m) return m[1];
    }
  } catch {
    // ignore unreadable env files
  }
  return '';
}

function loadWatcherConfig() {
  const pinnedCfg = readJsonSafe(PINNED_ALERTS_FILE);
  const prefsCfg = readJsonSafe(PREFERENCES_FILE);

  const rawPinned = Array.isArray(pinnedCfg?.pinnedLogins)
    ? pinnedCfg.pinnedLogins
    : Array.isArray(prefsCfg?.pinnedLogins)
      ? prefsCfg.pinnedLogins
      : [];

  const rawSettings =
    pinnedCfg?.settings && typeof pinnedCfg.settings === 'object'
      ? pinnedCfg.settings
      : prefsCfg?.liveAlerts && typeof prefsCfg.liveAlerts === 'object'
        ? prefsCfg.liveAlerts
        : {};

  const enabled = typeof rawSettings.enabled === 'boolean' ? rawSettings.enabled : true;
  const doNotDisturb =
    typeof rawSettings.doNotDisturb === 'boolean' ? rawSettings.doNotDisturb : false;
  const pauseDuringFullscreenGame =
    typeof rawSettings.pauseDuringFullscreenGame === 'boolean'
      ? rawSettings.pauseDuringFullscreenGame
      : true;
  const rawDuration = Number(rawSettings.notificationDurationSec);
  const notificationDurationSec = Number.isFinite(rawDuration)
    ? rawDuration <= 0
      ? 0
      : Math.max(3, Math.min(60, Math.round(rawDuration)))
    : 12;

  const mutedSet = new Set(
    (Array.isArray(rawSettings.mutedLogins) ? rawSettings.mutedLogins : [])
      .map(normalizeLogin)
      .filter(Boolean)
  );

  const pinnedLogins = Array.from(new Set(rawPinned.map(normalizeLogin).filter(Boolean)));
  const watchedLogins = enabled ? pinnedLogins.filter((l) => !mutedSet.has(l)) : [];

  const launcherPath =
    typeof pinnedCfg?.launcherPath === 'string' && pinnedCfg.launcherPath.trim()
      ? pinnedCfg.launcherPath.trim()
      : process.env.COUCHCAST_LAUNCHER_PATH || '';

  const configuredClientId =
    (typeof pinnedCfg?.clientId === 'string' && /^[A-Za-z0-9]{15,40}$/.test(pinnedCfg.clientId)
      ? pinnedCfg.clientId
      : '') ||
    (process.env.TWITCH_CLIENT_ID || '').trim() ||
    readClientIdFromEnvFile(path.join(CONFIG_DIR, '.env'));

  return {
    enabled,
    doNotDisturb,
    pauseDuringFullscreenGame,
    notificationDurationSec,
    pinnedLogins,
    watchedLogins,
    launcherPath,
    configuredClientId,
  };
}

function loadActiveAuthSession() {
  const raw = readJsonSafe(AUTH_SESSIONS_FILE);
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const now = Date.now();
  // Prefer the newest valid session (or one with a refresh token)
  const valid = raw.filter(
    (s) =>
      s &&
      typeof s === 'object' &&
      typeof s.accessToken === 'string' &&
      s.accessToken.length > 0 &&
      (s.expiresAt > now || Boolean(s.refreshToken))
  );
  if (valid.length === 0) return null;
  valid.sort((a, b) => (b.expiresAt || 0) - (a.expiresAt || 0));
  return valid[0];
}

function saveUpdatedAuthSession(updated) {
  const raw = readJsonSafe(AUTH_SESSIONS_FILE);
  if (!Array.isArray(raw)) return;
  const next = raw.map((item) =>
    item && item.sessionId === updated.sessionId ? { ...item, ...updated } : item
  );
  try {
    writeJsonAtomic(AUTH_SESSIONS_FILE, next, 0o600);
  } catch {
    // non-fatal if read-only
  }
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function refreshTwitchAccessToken(session, fallbackClientId) {
  const clientId = session.clientId || fallbackClientId;
  if (!session.refreshToken || !clientId) {
    return null;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: session.refreshToken,
  });

  const res = await fetchWithTimeout('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    return null;
  }

  const payload = await res.json();
  if (!payload?.access_token) return null;

  const expiresInSec = typeof payload.expires_in === 'number' ? payload.expires_in : 14_400;
  const refreshed = {
    ...session,
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token || session.refreshToken,
    expiresAt: Date.now() + Math.max(300, expiresInSec - 60) * 1000,
    clientId,
  };
  saveUpdatedAuthSession(refreshed);
  return refreshed;
}

async function helixGetJson(url, session, fallbackClientId) {
  let active = session;
  const clientId = active.clientId || fallbackClientId;
  if (!clientId) {
    throw new Error('Missing Twitch Client ID. Open CouchCast once while signed in.');
  }

  if (active.expiresAt && active.expiresAt <= Date.now() + 60_000 && active.refreshToken) {
    const refreshed = await refreshTwitchAccessToken(active, clientId);
    if (refreshed) active = refreshed;
  }

  const doRequest = (token) =>
    fetchWithTimeout(url, {
      headers: {
        'Client-Id': clientId,
        Authorization: `Bearer ${token}`,
      },
    });

  let res = await doRequest(active.accessToken);
  if (res.status === 401 && active.refreshToken) {
    const refreshed = await refreshTwitchAccessToken(active, clientId);
    if (refreshed) {
      active = refreshed;
      res = await doRequest(active.accessToken);
    }
  }

  if (res.status === 401) {
    throw new Error('Twitch login expired. Open CouchCast and sign in to Twitch again.');
  }
  if (!res.ok) {
    throw new Error(`Twitch API temporarily unavailable (HTTP ${res.status}).`);
  }

  return { json: await res.json(), session: active };
}

async function downloadStreamerAvatar(login, rawUrl) {
  const cleanLogin = normalizeLogin(login);
  if (!cleanLogin || typeof rawUrl !== 'string' || !rawUrl.trim()) return null;

  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== ALLOWED_AVATAR_HOST) {
      return null;
    }

    ensureDir(AVATARS_DIR, 0o700);
    const extMatch = parsed.pathname.match(/\.(png|jpe?g|webp)$/i);
    const ext = extMatch ? extMatch[0].toLowerCase() : '.png';
    const destPath = path.join(AVATARS_DIR, `${cleanLogin}${ext}`);

    // Reuse cached avatar for 24 hours
    try {
      const stat = fs.statSync(destPath);
      if (stat.size > 0 && Date.now() - stat.mtimeMs < 24 * 60 * 60 * 1000) {
        return destPath;
      }
    } catch {
      // not cached yet
    }

    const res = await fetchWithTimeout(parsed.toString());
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 2 * 1024 * 1024) return null;

    const tmpPath = `${destPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, buf, { mode: 0o600 });
    fs.renameSync(tmpPath, destPath);
    return destPath;
  } catch {
    return null;
  }
}

async function isKdeNotificationsInhibited() {
  try {
    const { stdout } = await execFileAsync(
      'gdbus',
      [
        'call',
        '--session',
        '--dest',
        'org.freedesktop.Notifications',
        '--object-path',
        '/org/freedesktop/Notifications',
        '--method',
        'org.freedesktop.DBus.Properties.Get',
        'org.freedesktop.Notifications',
        'Inhibited',
      ],
      { timeout: 2000 }
    );
    return /\btrue\b/i.test(stdout);
  } catch {
    return false;
  }
}

function isFullscreenGameProcessRunning() {
  try {
    if (fs.existsSync(GAME_ACTIVE_FLAG_FILE)) {
      const raw = fs.readFileSync(GAME_ACTIVE_FLAG_FILE, 'utf8').trim().toLowerCase();
      if (raw === '' || raw === '1' || raw === 'true' || raw === 'active') {
        return true;
      }
    }
  } catch {
    // ignore optional flag read error
  }

  try {
    const entries = fs.readdirSync('/proc');
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        const comm = fs.readFileSync(`/proc/${entry}/comm`, 'utf8').trim();
        if (GAME_PROCESS_PATTERNS.some((re) => re.test(comm))) {
          return true;
        }
      } catch {
        // process exited while scanning
      }
    }
  } catch {
    // non-Linux or unreadable /proc
  }
  return false;
}

async function evaluateSuppression(config) {
  if (config.doNotDisturb) {
    return { suppressed: true, reason: 'Do Not Disturb is turned on in CouchCast' };
  }

  const kdeInhibited = await isKdeNotificationsInhibited();
  if (kdeInhibited) {
    return { suppressed: true, reason: 'KDE Do Not Disturb / fullscreen inhibitor is active' };
  }

  if (config.pauseDuringFullscreenGame && isFullscreenGameProcessRunning()) {
    return { suppressed: true, reason: 'Paused while a fullscreen game is running' };
  }

  return { suppressed: false, reason: null };
}

function buildLaunchCommand(launcherPath, login) {
  const cleanLogin = normalizeLogin(login);
  if (!cleanLogin) return '';
  if (launcherPath) {
    return `"${launcherPath}" "couchcast://watch/${cleanLogin}"`;
  }
  return `xdg-open "couchcast://watch/${cleanLogin}"`;
}

function launchCouchCastStream(launcherPath, login) {
  const cleanLogin = normalizeLogin(login);
  if (!cleanLogin) return;
  const uri = `couchcast://watch/${cleanLogin}`;

  try {
    if (launcherPath && fs.existsSync(launcherPath)) {
      const child = spawn(launcherPath, [uri], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return;
    }
  } catch {
    // fall through to xdg-open
  }

  try {
    const child = spawn('xdg-open', [uri], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch {
    // ignore launch error
  }
}

function appendBuildSlateAlert(record) {
  const existing = readJsonSafe(ALERTS_FEED_FILE);
  const list = Array.isArray(existing?.alerts) ? existing.alerts : [];
  const nextAlerts = [record, ...list].slice(0, MAX_FEED_ALERTS);
  writeJsonAtomic(
    ALERTS_FEED_FILE,
    {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      alerts: nextAlerts,
    },
    0o644
  );
}

// Track active KDE desktop notification IDs -> { login, launcherPath } for click-to-watch
const activeNotificationTargets = new Map();
let dbusMonitorProc = null;

function startDbusActionListener() {
  if (dbusMonitorProc) return;
  try {
    const proc = spawn(
      'gdbus',
      [
        'monitor',
        '--session',
        '--dest',
        'org.freedesktop.Notifications',
        '--object-path',
        '/org/freedesktop/Notifications',
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    dbusMonitorProc = proc;

    let buffer = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        // Match: /org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 42, 'default')
        const invoked = line.match(/ActionInvoked\s*\((?:uint32\s+)?(\d+),\s*'([^']+)'\)/);
        if (invoked) {
          const id = Number(invoked[1]);
          const target = activeNotificationTargets.get(id);
          if (target) {
            activeNotificationTargets.delete(id);
            launchCouchCastStream(target.launcherPath, target.login);
          }
          continue;
        }
        const closed = line.match(/NotificationClosed\s*\((?:uint32\s+)?(\d+),/);
        if (closed) {
          activeNotificationTargets.delete(Number(closed[1]));
        }
      }
    });

    proc.on('exit', () => {
      if (dbusMonitorProc === proc) {
        dbusMonitorProc = null;
      }
    });
    proc.on('error', () => {
      if (dbusMonitorProc === proc) {
        dbusMonitorProc = null;
      }
    });
  } catch {
    dbusMonitorProc = null;
  }
}

async function sendFreedesktopNotification({
  login,
  displayName,
  title,
  gameName,
  avatarPath,
  durationSec,
  launcherPath,
  isTest,
}) {
  const summary = isTest
    ? `${displayName} is LIVE (Test Alert)`
    : `${displayName} is now LIVE`;
  const cleanGame = (gameName || '').trim();
  const cleanTitle = (title || '').trim();
  const bodyLines = [];
  if (cleanGame) bodyLines.push(`Playing ${cleanGame}`);
  if (cleanTitle) bodyLines.push(cleanTitle);
  const body = bodyLines.join('\n') || 'Open CouchCast to watch in full screen.';

  const icon = avatarPath && fs.existsSync(avatarPath) ? avatarPath : 'org.couchcast.TwitchTV';
  const expireMs = durationSec <= 0 ? 0 : durationSec * 1000;

  // Prefer gdbus directly so clicking the KDE notification triggers ActionInvoked -> open CouchCast
  try {
    startDbusActionListener();
    const hints = avatarPath && fs.existsSync(avatarPath)
      ? `{'desktop-entry': <'org.couchcast.TwitchTV'>, 'urgency': <byte 1>, 'image-path': <${JSON.stringify(avatarPath)}>}`
      : `{'desktop-entry': <'org.couchcast.TwitchTV'>, 'urgency': <byte 1>}`;

    const { stdout } = await execFileAsync(
      'gdbus',
      [
        'call',
        '--session',
        '--dest',
        'org.freedesktop.Notifications',
        '--object-path',
        '/org/freedesktop/Notifications',
        '--method',
        'org.freedesktop.Notifications.Notify',
        'CouchCast',
        '0',
        icon,
        summary,
        body,
        "['default', 'Watch in CouchCast', 'watch', 'Watch Now']",
        hints,
        String(expireMs),
      ],
      { timeout: 4000 }
    );

    const idMatch = stdout.match(/\(uint32\s+(\d+),\)/) || stdout.match(/(\d+)/);
    if (idMatch) {
      const notifId = Number(idMatch[1]);
      if (Number.isFinite(notifId) && notifId > 0) {
        activeNotificationTargets.set(notifId, { login, launcherPath });
        setTimeout(() => activeNotificationTargets.delete(notifId), 15 * 60 * 1000).unref();
      }
    }
    return true;
  } catch {
    // Fallback to notify-send if gdbus is unavailable
  }

  try {
    const args = ['--app-name=CouchCast', '--icon', icon];
    if (expireMs > 0) {
      args.push('--expire-time', String(expireMs));
    }
    args.push(summary, body);
    await execFileAsync('notify-send', args, { timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

const state = {
  isInitialSync: true,
  previousLiveSet: new Set(),
  lastCheckedAt: null,
  lastAlertAt: null,
  lastError: null,
  lastErrorAt: null,
  pausedReason: null,
  watchedLogins: [],
  currentlyLiveLogins: [],
};

function persistWatcherStatus() {
  try {
    writeJsonAtomic(
      STATUS_FILE,
      {
        pid: process.pid,
        updatedAt: new Date().toISOString(),
        lastCheckedAt: state.lastCheckedAt,
        lastAlertAt: state.lastAlertAt,
        watchedLogins: state.watchedLogins,
        currentlyLiveLogins: state.currentlyLiveLogins,
        pausedReason: state.pausedReason,
        lastError: state.lastError,
        lastErrorAt: state.lastErrorAt,
      },
      0o600
    );
  } catch {
    // never crash on status write failure
  }
}

let pollInFlight = false;

async function runPollCycle() {
  if (pollInFlight) return;
  pollInFlight = true;

  try {
    const config = loadWatcherConfig();
    state.watchedLogins = config.watchedLogins;
    state.lastCheckedAt = new Date().toISOString();

    if (!config.enabled) {
      state.pausedReason = 'Live alerts are turned off in CouchCast Settings';
      state.currentlyLiveLogins = [];
      state.previousLiveSet.clear();
      state.isInitialSync = true;
      state.lastError = null;
      persistWatcherStatus();
      return;
    }

    if (config.watchedLogins.length === 0) {
      state.pausedReason = 'No active pinned streamers to watch';
      state.currentlyLiveLogins = [];
      state.previousLiveSet.clear();
      state.isInitialSync = true;
      state.lastError = null;
      persistWatcherStatus();
      return;
    }

    const session = loadActiveAuthSession();
    if (!session) {
      state.pausedReason = null;
      state.lastError = 'Not signed in to Twitch. Open CouchCast and sign in to enable live alerts.';
      state.lastErrorAt = new Date().toISOString();
      persistWatcherStatus();
      return;
    }

    // One batched Twitch Helix API request for all monitored pinned streamers
    const params = new URLSearchParams();
    for (const login of config.watchedLogins) {
      params.append('user_login', login);
    }
    const streamsUrl = `https://api.twitch.tv/helix/streams?${params.toString()}`;
    const { json: streamsPayload, session: activeSession } = await helixGetJson(
      streamsUrl,
      session,
      config.configuredClientId
    );

    const liveStreams = Array.isArray(streamsPayload?.data) ? streamsPayload.data : [];
    const liveByLogin = new Map();
    for (const item of liveStreams) {
      const login = normalizeLogin(item?.user_login);
      if (login) {
        liveByLogin.set(login, item);
      }
    }

    const currentLiveSet = new Set(liveByLogin.keys());
    const newlyLive = [];
    for (const login of config.watchedLogins) {
      if (currentLiveSet.has(login) && !state.isInitialSync && !state.previousLiveSet.has(login)) {
        newlyLive.push(login);
      }
    }

    state.previousLiveSet = new Set(
      config.watchedLogins.filter((login) => currentLiveSet.has(login))
    );
    state.currentlyLiveLogins = Array.from(state.previousLiveSet);
    state.isInitialSync = false;
    state.lastError = null;

    const suppression = await evaluateSuppression(config);
    state.pausedReason = suppression.suppressed ? suppression.reason : null;

    if (newlyLive.length > 0) {
      // Fetch profile pictures for newly live streamers in one batched call
      const avatarByLogin = new Map();
      try {
        const userParams = new URLSearchParams();
        for (const login of newlyLive) {
          userParams.append('login', login);
        }
        const { json: usersPayload } = await helixGetJson(
          `https://api.twitch.tv/helix/users?${userParams.toString()}`,
          activeSession,
          config.configuredClientId
        );
        const users = Array.isArray(usersPayload?.data) ? usersPayload.data : [];
        for (const user of users) {
          const login = normalizeLogin(user?.login);
          if (login && typeof user.profile_image_url === 'string') {
            const localAvatar = await downloadStreamerAvatar(login, user.profile_image_url);
            if (localAvatar) {
              avatarByLogin.set(login, localAvatar);
            }
          }
        }
      } catch {
        // avatar download is optional; continue sending alert
      }

      for (const login of newlyLive) {
        const stream = liveByLogin.get(login);
        const displayName = String(stream?.user_name || login);
        const title = String(stream?.title || '');
        const gameName = String(stream?.game_name || 'Twitch');
        const viewerCount = Number(stream?.viewer_count || 0);
        const startedAt = String(stream?.started_at || new Date().toISOString());
        const avatarPath = avatarByLogin.get(login) || null;
        const durationMs =
          config.notificationDurationSec <= 0 ? 0 : config.notificationDurationSec * 1000;

        const record = {
          id: `${login}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          source: 'couchcast',
          type: 'stream-live',
          login,
          displayName,
          title,
          gameName,
          viewerCount,
          avatarPath,
          startedAt,
          createdAt: new Date().toISOString(),
          durationMs,
          actionUri: `couchcast://watch/${login}`,
          launchCommand: buildLaunchCommand(config.launcherPath, login),
          suppressed: suppression.suppressed,
          suppressedReason: suppression.reason,
          isTest: false,
          read: false,
        };

        appendBuildSlateAlert(record);
        state.lastAlertAt = record.createdAt;

        if (!suppression.suppressed) {
          await sendFreedesktopNotification({
            login,
            displayName,
            title,
            gameName,
            avatarPath,
            durationSec: config.notificationDurationSec,
            launcherPath: config.launcherPath,
            isTest: false,
          });
        }
      }
    }

    persistWatcherStatus();
  } catch (error) {
    const message =
      error instanceof Error
        ? error.name === 'AbortError'
          ? 'Twitch check timed out. Will retry automatically.'
          : error.message
        : String(error);
    state.lastError = message;
    state.lastErrorAt = new Date().toISOString();
    persistWatcherStatus();
  } finally {
    pollInFlight = false;
  }
}

async function runOneShotTestAlert() {
  const config = loadWatcherConfig();
  const argLoginIdx = process.argv.indexOf('--login');
  const requestedLogin =
    argLoginIdx >= 0 && process.argv[argLoginIdx + 1]
      ? normalizeLogin(process.argv[argLoginIdx + 1])
      : null;
  const login = requestedLogin || config.pinnedLogins[0] || 'localeclown';
  const displayName = login;
  const durationMs =
    config.notificationDurationSec <= 0 ? 0 : config.notificationDurationSec * 1000;

  const record = {
    id: `test-${login}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    source: 'couchcast',
    type: 'stream-live',
    login,
    displayName,
    title: 'Test live alert — select to open CouchCast in full screen',
    gameName: 'CouchCast Live Alerts',
    viewerCount: 0,
    avatarPath: null,
    startedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    durationMs,
    actionUri: `couchcast://watch/${login}`,
    launchCommand: buildLaunchCommand(config.launcherPath, login),
    suppressed: false,
    suppressedReason: null,
    isTest: true,
    read: false,
  };

  appendBuildSlateAlert(record);
  await sendFreedesktopNotification({
    login,
    displayName,
    title: record.title,
    gameName: record.gameName,
    avatarPath: null,
    durationSec: config.notificationDurationSec,
    launcherPath: config.launcherPath,
    isTest: true,
  });

  // Stay alive briefly (up to 60s) if gdbus action listener is waiting for a click on the test toast
  if (dbusMonitorProc) {
    setTimeout(() => {
      try {
        dbusMonitorProc?.kill();
      } catch {
        // ignore
      }
      process.exit(0);
    }, Math.max(15_000, durationMs || 30_000));
  } else {
    process.exit(0);
  }
}

if (process.argv.includes('--test-alert')) {
  void runOneShotTestAlert();
} else {
  ensureDir(CONFIG_DIR, 0o700);
  startDbusActionListener();

  // Watch config folder for live edits to pinned-alerts.json or preferences.json (no restart needed)
  let reloadDebounce = null;
  try {
    fs.watch(CONFIG_DIR, (_eventType, filename) => {
      if (
        filename === 'pinned-alerts.json' ||
        filename === 'preferences.json' ||
        filename === 'auth-sessions.json'
      ) {
        if (reloadDebounce) clearTimeout(reloadDebounce);
        reloadDebounce = setTimeout(() => {
          void runPollCycle();
        }, 750);
      }
    });
  } catch {
    // fs.watch is optional; 60s timer still runs cleanly
  }

  void runPollCycle();
  setInterval(() => {
    void runPollCycle();
  }, POLL_INTERVAL_MS);

  const shutdown = () => {
    try {
      dbusMonitorProc?.kill();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
