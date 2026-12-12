import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  BuildSlateAlertRecord,
  LiveAlertsSettings,
  LiveWatcherHealthStatus,
} from '../types/twitch.ts';
import type { LocalAccountSnapshot } from '../utils/localAccountStorage.ts';
import {
  buildCouchCastWatchUri,
  normalizeTwitchLogin,
  resolveMonitoredPinnedLogins,
  sanitizeLiveAlertsSettings,
} from '../utils/liveAlertsConfig.ts';
import { logOperationError } from '../utils/errorLogger.ts';

const execFileAsync = promisify(execFile);

const SERVICE_NAME = 'couchcast-live-watcher.service';
const DESKTOP_ENTRY_NAME = 'org.couchcast.TwitchTV.desktop';
const MAX_FEED_ALERTS = 25;

export interface LiveWatcherPaths {
  configDir: string;
  pinnedAlertsFile: string;
  statusFile: string;
  alertsFeedFile: string;
  watcherInstallDir: string;
  watcherScriptPath: string;
  systemdUserDir: string;
  systemdUnitPath: string;
  applicationsDir: string;
  desktopEntryPath: string;
}

export function getLiveWatcherPaths(): LiveWatcherPaths {
  const home = os.homedir();
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  const xdgData = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');

  const configDir = path.join(xdgConfig, 'couchcast');
  const watcherInstallDir = path.join(xdgData, 'couchcast');
  const systemdUserDir = path.join(xdgConfig, 'systemd', 'user');
  const applicationsDir = path.join(xdgData, 'applications');

  return {
    configDir,
    pinnedAlertsFile: path.join(configDir, 'pinned-alerts.json'),
    statusFile: path.join(configDir, 'watcher-status.json'),
    alertsFeedFile: path.join(configDir, 'buildslate-alerts.json'),
    watcherInstallDir,
    watcherScriptPath: path.join(watcherInstallDir, 'couchcast-live-watcher.mjs'),
    systemdUserDir,
    systemdUnitPath: path.join(systemdUserDir, SERVICE_NAME),
    applicationsDir,
    desktopEntryPath: path.join(applicationsDir, DESKTOP_ENTRY_NAME),
  };
}

function writeFileAtomic(targetPath: string, content: string, mode = 0o600): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, targetPath);
  try {
    fs.chmodSync(targetPath, mode);
  } catch {
    // ignore chmod failure on non-POSIX filesystems
  }
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function commandExists(bin: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', [bin], { timeout: 2000 });
    const resolved = stdout.trim().split(/\r?\n/)[0]?.trim() || '';
    return resolved && fs.existsSync(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

export function resolveCouchCastLauncherPath(): string {
  const appImage = (process.env.APPIMAGE || '').trim();
  if (appImage) {
    const resolved = path.resolve(appImage);
    if (fs.existsSync(resolved)) return resolved;
  }
  if (process.env.FLATPAK_ID) {
    return 'flatpak';
  }
  return process.execPath || '';
}

function resolveBundledWatcherSourcePath(flatpakDir?: string): string | null {
  const candidates = [
    typeof __dirname === 'string'
      ? path.join(__dirname, 'dist', 'couchcast-live-watcher.mjs')
      : '',
    typeof __dirname === 'string'
      ? path.join(__dirname, 'flatpak', 'couchcast-live-watcher.mjs')
      : '',
    flatpakDir ? path.join(flatpakDir, 'couchcast-live-watcher.mjs') : '',
    path.resolve(process.cwd(), 'flatpak', 'couchcast-live-watcher.mjs'),
    '/app/couchcast/flatpak/couchcast-live-watcher.mjs',
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

/**
 * Atomically mirrors CouchCast's current pinned streamers and live-alert settings
 * into ~/.config/couchcast/pinned-alerts.json so the standalone background watcher
 * hot-reloads changes immediately without restarting.
 */
export function syncPinnedAlertsConfigFile(params: {
  snapshot: LocalAccountSnapshot;
  clientId?: string;
}): void {
  try {
    const paths = getLiveWatcherPaths();
    const settings: LiveAlertsSettings = sanitizeLiveAlertsSettings(params.snapshot.liveAlerts);
    const launcherPath = resolveCouchCastLauncherPath();
    const existing = readJsonSafe<Record<string, unknown>>(paths.pinnedAlertsFile);

    const effectiveClientId =
      (params.clientId && /^[A-Za-z0-9]{15,40}$/.test(params.clientId) ? params.clientId : '') ||
      (typeof existing?.clientId === 'string' ? existing.clientId : '');

    const payload = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      pinnedLogins: params.snapshot.pinnedLogins,
      watchedLogins: resolveMonitoredPinnedLogins(params.snapshot.pinnedLogins, settings),
      settings,
      launcherPath: launcherPath === 'flatpak' ? '' : launcherPath,
      clientId: effectiveClientId,
    };

    writeFileAtomic(paths.pinnedAlertsFile, JSON.stringify(payload, null, 2) + '\n', 0o600);
  } catch (error: unknown) {
    logOperationError('liveWatcher.syncPinnedAlertsConfig', error);
  }
}

async function detectWatcherRuntime(): Promise<{
  binary: string;
  argsPrefix: string[];
  envLines: string[];
} | null> {
  const bunPath = await commandExists('bun');
  if (bunPath) {
    return { binary: bunPath, argsPrefix: [], envLines: [] };
  }

  const nodePath = await commandExists('node');
  if (nodePath) {
    return { binary: nodePath, argsPrefix: [], envLines: [] };
  }

  // Fallback: reuse the CouchCast AppImage binary itself in lightweight headless Node mode
  const appImage = (process.env.APPIMAGE || '').trim();
  if (appImage && fs.existsSync(appImage)) {
    return {
      binary: path.resolve(appImage),
      argsPrefix: [],
      envLines: ['Environment=ELECTRON_RUN_AS_NODE=1'],
    };
  }

  return null;
}

async function runSystemctlUser(args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('systemctl', ['--user', ...args], {
      timeout: 6000,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error: unknown) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: String(err?.stdout || '').trim(),
      stderr: String(err?.stderr || err?.message || '').trim(),
    };
  }
}

function readRecentAlerts(alertsFeedPath: string): BuildSlateAlertRecord[] {
  const feed = readJsonSafe<{ alerts?: unknown }>(alertsFeedPath);
  if (!feed || !Array.isArray(feed.alerts)) return [];
  return feed.alerts.slice(0, MAX_FEED_ALERTS) as BuildSlateAlertRecord[];
}

export async function getLiveWatcherHealthStatus(options: {
  runtimeMode: 'electron' | 'web';
}): Promise<LiveWatcherHealthStatus> {
  const paths = getLiveWatcherPaths();
  const isLinux = process.platform === 'linux';
  const isFlatpak = Boolean(process.env.FLATPAK_ID);

  const statusDoc = readJsonSafe<{
    pid?: number;
    lastCheckedAt?: string | null;
    lastAlertAt?: string | null;
    watchedLogins?: string[];
    currentlyLiveLogins?: string[];
    pausedReason?: string | null;
    lastError?: string | null;
    lastErrorAt?: string | null;
  }>(paths.statusFile);

  const recentAlerts = readRecentAlerts(paths.alertsFeedFile);
  const serviceInstalled = fs.existsSync(paths.systemdUnitPath) && fs.existsSync(paths.watcherScriptPath);
  const launcherPath = resolveCouchCastLauncherPath();

  if (options.runtimeMode !== 'electron' || !isLinux) {
    return {
      supported: false,
      unsupportedReason:
        options.runtimeMode !== 'electron'
          ? 'Background desktop alerts are managed from the installed CouchCast Linux AppImage.'
          : 'Background live watcher is built for Fedora / Linux desktop sessions.',
      runtimeMode: options.runtimeMode,
      serviceInstalled,
      serviceActive: false,
      serviceEnabled: false,
      serviceStateText: options.runtimeMode !== 'electron' ? 'Desktop app only' : 'Unsupported OS',
      watcherScriptPath: paths.watcherScriptPath,
      configFilePath: paths.pinnedAlertsFile,
      statusFilePath: paths.statusFile,
      alertsFeedPath: paths.alertsFeedFile,
      launcherPath,
      runtimeBinary: null,
      pid: typeof statusDoc?.pid === 'number' ? statusDoc.pid : null,
      lastCheckedAt: statusDoc?.lastCheckedAt ?? null,
      lastAlertAt: statusDoc?.lastAlertAt ?? null,
      watchedLogins: Array.isArray(statusDoc?.watchedLogins) ? statusDoc.watchedLogins : [],
      currentlyLiveLogins: Array.isArray(statusDoc?.currentlyLiveLogins)
        ? statusDoc.currentlyLiveLogins
        : [],
      pausedReason: statusDoc?.pausedReason ?? null,
      lastError: statusDoc?.lastError ?? null,
      lastErrorAt: statusDoc?.lastErrorAt ?? null,
      recentAlerts,
    };
  }

  const systemctlBin = await commandExists('systemctl');
  const runtime = await detectWatcherRuntime();

  if (!systemctlBin) {
    return {
      supported: false,
      unsupportedReason: isFlatpak
        ? 'Flatpak sandbox blocks direct systemd control; use the AppImage or enable host session access.'
        : 'systemd user session manager (systemctl) was not found in this environment.',
      runtimeMode: options.runtimeMode,
      serviceInstalled,
      serviceActive: false,
      serviceEnabled: false,
      serviceStateText: 'Unavailable',
      watcherScriptPath: paths.watcherScriptPath,
      configFilePath: paths.pinnedAlertsFile,
      statusFilePath: paths.statusFile,
      alertsFeedPath: paths.alertsFeedFile,
      launcherPath,
      runtimeBinary: runtime?.binary ?? null,
      pid: typeof statusDoc?.pid === 'number' ? statusDoc.pid : null,
      lastCheckedAt: statusDoc?.lastCheckedAt ?? null,
      lastAlertAt: statusDoc?.lastAlertAt ?? null,
      watchedLogins: Array.isArray(statusDoc?.watchedLogins) ? statusDoc.watchedLogins : [],
      currentlyLiveLogins: Array.isArray(statusDoc?.currentlyLiveLogins)
        ? statusDoc.currentlyLiveLogins
        : [],
      pausedReason: statusDoc?.pausedReason ?? null,
      lastError: statusDoc?.lastError ?? null,
      lastErrorAt: statusDoc?.lastErrorAt ?? null,
      recentAlerts,
    };
  }

  const [activeCheck, enabledCheck] = await Promise.all([
    runSystemctlUser(['is-active', SERVICE_NAME]),
    runSystemctlUser(['is-enabled', SERVICE_NAME]),
  ]);

  const serviceActive = activeCheck.ok && activeCheck.stdout === 'active';
  const serviceEnabled = enabledCheck.ok && enabledCheck.stdout === 'enabled';

  let serviceStateText = 'Stopped';
  if (serviceActive) {
    serviceStateText = statusDoc?.pausedReason ? 'Paused' : 'Running';
  } else if (!serviceInstalled) {
    serviceStateText = 'Not set up yet';
  } else if (activeCheck.stdout === 'failed') {
    serviceStateText = 'Failed (will auto-restart)';
  }

  return {
    supported: true,
    unsupportedReason: null,
    runtimeMode: options.runtimeMode,
    serviceInstalled,
    serviceActive,
    serviceEnabled,
    serviceStateText,
    watcherScriptPath: paths.watcherScriptPath,
    configFilePath: paths.pinnedAlertsFile,
    statusFilePath: paths.statusFile,
    alertsFeedPath: paths.alertsFeedFile,
    launcherPath,
    runtimeBinary: runtime?.binary ?? null,
    pid: serviceActive && typeof statusDoc?.pid === 'number' ? statusDoc.pid : null,
    lastCheckedAt: statusDoc?.lastCheckedAt ?? null,
    lastAlertAt: statusDoc?.lastAlertAt ?? null,
    watchedLogins: Array.isArray(statusDoc?.watchedLogins) ? statusDoc.watchedLogins : [],
    currentlyLiveLogins: Array.isArray(statusDoc?.currentlyLiveLogins)
      ? statusDoc.currentlyLiveLogins
      : [],
    pausedReason: statusDoc?.pausedReason ?? null,
    lastError: statusDoc?.lastError ?? null,
    lastErrorAt: statusDoc?.lastErrorAt ?? null,
    recentAlerts,
  };
}

function registerDesktopDeepLinkHandler(paths: LiveWatcherPaths, launcherPath: string): void {
  const execLine =
    launcherPath && launcherPath !== 'flatpak' && fs.existsSync(launcherPath)
      ? `"${launcherPath}" %u`
      : 'flatpak run org.couchcast.TwitchTV %u';

  const desktopEntry = `[Desktop Entry]
Type=Application
Name=CouchCast
GenericName=10-Foot Twitch TV Player
Comment=Watch 1080p60 Twitch streams from the couch with translucent BetterTTV emote chat overlay
Exec=${execLine}
Icon=org.couchcast.TwitchTV
Terminal=false
Categories=AudioVideo;Video;TV;Network;
StartupNotify=true
StartupWMClass=couchcast
MimeType=x-scheme-handler/couchcast;
X-KDE-FormFactor=tv;desktop;
`;

  writeFileAtomic(paths.desktopEntryPath, desktopEntry, 0o644);
}

export async function installAndEnableLiveWatcher(options: {
  runtimeMode: 'electron' | 'web';
  flatpakDir?: string;
  snapshot: LocalAccountSnapshot;
  clientId?: string;
}): Promise<{ ok: boolean; error?: string; status: LiveWatcherHealthStatus }> {
  const paths = getLiveWatcherPaths();
  syncPinnedAlertsConfigFile({ snapshot: options.snapshot, clientId: options.clientId });

  if (options.runtimeMode !== 'electron' || process.platform !== 'linux') {
    return {
      ok: false,
      error: 'Install and run CouchCast on Fedora Linux (AppImage) to enable the background watcher.',
      status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
    };
  }

  const sourceScript = resolveBundledWatcherSourcePath(options.flatpakDir);
  if (!sourceScript) {
    return {
      ok: false,
      error: 'Bundled live watcher script could not be located inside the CouchCast package.',
      status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
    };
  }

  const runtime = await detectWatcherRuntime();
  if (!runtime) {
    return {
      ok: false,
      error: 'Could not find bun, node, or the AppImage runtime to launch the background watcher.',
      status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
    };
  }

  try {
    // 1. Install standalone watcher script to ~/.local/share/couchcast/couchcast-live-watcher.mjs
    const scriptContent = fs.readFileSync(sourceScript, 'utf8');
    writeFileAtomic(paths.watcherScriptPath, scriptContent, 0o700);

    // 2. Register couchcast:// deep-link handler pointing to this AppImage
    const launcherPath = resolveCouchCastLauncherPath();
    registerDesktopDeepLinkHandler(paths, launcherPath);
    try {
      await execFileAsync(
        'xdg-mime',
        ['default', DESKTOP_ENTRY_NAME, 'x-scheme-handler/couchcast'],
        { timeout: 3000 }
      );
    } catch {
      // non-fatal if xdg-mime isn't present
    }
    try {
      await execFileAsync('update-desktop-database', [paths.applicationsDir], { timeout: 3000 });
    } catch {
      // non-fatal if update-desktop-database isn't present
    }

    // 3. Install systemd --user service unit (auto-starts at login, auto-restarts on crash, low RAM)
    const execStartParts = [runtime.binary, ...runtime.argsPrefix, paths.watcherScriptPath]
      .map((part) => `"${part.replace(/["\\]/g, '\\$&')}"`)
      .join(' ');

    const safeLauncherEnv =
      launcherPath && launcherPath !== 'flatpak'
        ? launcherPath.replace(/[\r\n]/g, '').replace(/["\\]/g, '\\$&')
        : '';
    const envLines = [
      ...runtime.envLines,
      ...(safeLauncherEnv ? [`Environment="COUCHCAST_LAUNCHER_PATH=${safeLauncherEnv}"`] : []),
    ];

    const unitFile = `[Unit]
Description=CouchCast Background Pinned Streamer Live Alerts
After=graphical-session.target network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${execStartParts}
${envLines.join('\n')}
Restart=on-failure
RestartSec=10
Nice=10
MemoryHigh=64M
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=default.target
`;

    writeFileAtomic(paths.systemdUnitPath, unitFile, 0o644);

    // 4. Reload systemd user daemon and enable + start immediately
    const reloadRes = await runSystemctlUser(['daemon-reload']);
    if (!reloadRes.ok) {
      return {
        ok: false,
        error: reloadRes.stderr || 'Failed to reload systemd user services.',
        status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
      };
    }

    const enableRes = await runSystemctlUser(['enable', '--now', SERVICE_NAME]);
    if (!enableRes.ok) {
      return {
        ok: false,
        error: enableRes.stderr || 'Failed to enable and start the background watcher service.',
        status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
      };
    }

    // Restart if it was already running so it picks up any updated script/runtime cleanly
    await runSystemctlUser(['restart', SERVICE_NAME]);

    return {
      ok: true,
      status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
    };
  } catch (error: unknown) {
    logOperationError('liveWatcher.installAndEnable', error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Unable to enable background watcher.',
      status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
    };
  }
}

export async function stopAndDisableLiveWatcher(options: {
  runtimeMode: 'electron' | 'web';
}): Promise<{ ok: boolean; error?: string; status: LiveWatcherHealthStatus }> {
  if (options.runtimeMode !== 'electron' || process.platform !== 'linux') {
    return {
      ok: false,
      error: 'Background watcher controls are only active in the Linux desktop app.',
      status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
    };
  }

  const res = await runSystemctlUser(['disable', '--now', SERVICE_NAME]);
  return {
    ok: res.ok,
    ...(res.ok ? {} : { error: res.stderr || 'Unable to stop background watcher service.' }),
    status: await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode }),
  };
}

export async function sendTestLiveAlert(options: {
  runtimeMode: 'electron' | 'web';
  flatpakDir?: string;
  snapshot: LocalAccountSnapshot;
  requestedLogin?: string;
}): Promise<{
  ok: boolean;
  alert: BuildSlateAlertRecord;
  desktopNotificationSent: boolean;
  status: LiveWatcherHealthStatus;
}> {
  const paths = getLiveWatcherPaths();
  const settings = sanitizeLiveAlertsSettings(options.snapshot.liveAlerts);
  const login =
    normalizeTwitchLogin(options.requestedLogin) ||
    normalizeTwitchLogin(options.snapshot.pinnedLogins[0]) ||
    'localeclown';

  const actionUri = buildCouchCastWatchUri(login) || `couchcast://watch/${login}`;
  const launcherPath = resolveCouchCastLauncherPath();
  const launchCommand =
    launcherPath && launcherPath !== 'flatpak'
      ? `"${launcherPath}" "${actionUri}"`
      : `xdg-open "${actionUri}"`;
  const durationMs =
    settings.notificationDurationSec <= 0 ? 0 : settings.notificationDurationSec * 1000;

  const alert: BuildSlateAlertRecord = {
    id: `test-${login}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    source: 'couchcast',
    type: 'stream-live',
    login,
    displayName: login,
    title: 'Test live alert — click or press A to open this stream in CouchCast',
    gameName: 'CouchCast Live Alerts',
    viewerCount: 0,
    avatarPath: null,
    startedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    durationMs,
    actionUri,
    launchCommand,
    suppressed: false,
    suppressedReason: null,
    isTest: true,
    read: false,
  };

  let desktopNotificationSent = false;

  // On Linux desktop, prefer spawning the standalone watcher in --test-alert mode
  // so clicking the KDE notification triggers ActionInvoked -> open stream in CouchCast.
  if (options.runtimeMode === 'electron' && process.platform === 'linux') {
    const scriptPath = fs.existsSync(paths.watcherScriptPath)
      ? paths.watcherScriptPath
      : resolveBundledWatcherSourcePath(options.flatpakDir);
    const runtime = scriptPath ? await detectWatcherRuntime() : null;
    if (scriptPath && runtime) {
      try {
        const env: NodeJS.ProcessEnv = { ...process.env };
        if (runtime.envLines.some((line) => line.includes('ELECTRON_RUN_AS_NODE=1'))) {
          env.ELECTRON_RUN_AS_NODE = '1';
        }
        if (launcherPath && launcherPath !== 'flatpak') {
          env.COUCHCAST_LAUNCHER_PATH = launcherPath;
        }
        const child = spawn(
          runtime.binary,
          [...runtime.argsPrefix, scriptPath, '--test-alert', '--login', login],
          {
            detached: true,
            stdio: 'ignore',
            env,
          }
        );
        child.unref();
        desktopNotificationSent = true;
      } catch {
        desktopNotificationSent = false;
      }
    }
  }

  // Ensure the BuildSlateOS Alerts JSON feed always receives the test alert immediately
  if (!desktopNotificationSent) {
    try {
      const existing = readJsonSafe<{ alerts?: BuildSlateAlertRecord[] }>(paths.alertsFeedFile);
      const list = Array.isArray(existing?.alerts) ? existing.alerts : [];
      const nextAlerts = [alert, ...list].slice(0, MAX_FEED_ALERTS);
      writeFileAtomic(
        paths.alertsFeedFile,
        JSON.stringify(
          {
            schemaVersion: 1,
            updatedAt: new Date().toISOString(),
            alerts: nextAlerts,
          },
          null,
          2
        ) + '\n',
        0o644
      );
    } catch (error: unknown) {
      logOperationError('liveWatcher.writeTestAlertFeed', error);
    }

    if (options.runtimeMode === 'electron' && process.platform === 'linux') {
      const summary = `${alert.displayName} is LIVE (Test Alert)`;
      const body = `${alert.gameName}\n${alert.title}`;
      try {
        const args = ['--app-name=CouchCast', '--icon', 'org.couchcast.TwitchTV'];
        if (durationMs > 0) {
          args.push('--expire-time', String(durationMs));
        }
        args.push(summary, body);
        await execFileAsync('notify-send', args, { timeout: 4000 });
        desktopNotificationSent = true;
      } catch {
        desktopNotificationSent = false;
      }
    }
  }

  const status = await getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode });
  return {
    ok: true,
    alert,
    desktopNotificationSent,
    status,
  };
}

export async function clearBuildSlateAlertsFeed(options: {
  runtimeMode: 'electron' | 'web';
}): Promise<LiveWatcherHealthStatus> {
  const paths = getLiveWatcherPaths();
  try {
    writeFileAtomic(
      paths.alertsFeedFile,
      JSON.stringify(
        {
          schemaVersion: 1,
          updatedAt: new Date().toISOString(),
          alerts: [],
        },
        null,
        2
      ) + '\n',
      0o644
    );
  } catch (error: unknown) {
    logOperationError('liveWatcher.clearAlertsFeed', error);
  }
  return getLiveWatcherHealthStatus({ runtimeMode: options.runtimeMode });
}
