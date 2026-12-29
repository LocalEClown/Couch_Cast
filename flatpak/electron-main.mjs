import { app, BrowserWindow, powerSaveBlocker, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

app.setName('couchcast');
const IS_CLEANUP_MODE =
  process.argv.includes('--reset-data') || process.argv.includes('--uninstall-cleanup');

const WATCH_LOGIN_RE = /^[a-z0-9_]{1,40}$/;

function normalizeWatchLogin(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  return WATCH_LOGIN_RE.test(cleaned) ? cleaned : null;
}

function parseWatchTargetArg(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (trimmed.startsWith('--watch=')) return normalizeWatchLogin(trimmed.slice('--watch='.length));
  if (trimmed.startsWith('--channel=')) return normalizeWatchLogin(trimmed.slice('--channel='.length));
  if (/^couchcast:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol.toLowerCase() !== 'couchcast:') return null;
      const host = parsed.hostname.toLowerCase();
      const segs = parsed.pathname.split('/').map((s) => s.trim()).filter(Boolean);
      if (host === 'watch' || host === 'channel' || host === 'stream') {
        return segs.length === 1 ? normalizeWatchLogin(segs[0]) : null;
      }
      return segs.length === 0 ? normalizeWatchLogin(host) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function extractWatchLoginFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const direct = parseWatchTargetArg(arg);
    if (direct) return direct;
    if ((arg === '--watch' || arg === '--channel') && i + 1 < argv.length) {
      const next = normalizeWatchLogin(argv[i + 1]);
      if (next) return next;
    }
  }
  return null;
}

let pendingWatchLogin = extractWatchLoginFromArgv(process.argv);

const IS_UPDATE_RELAUNCH = process.argv.includes('--update-relaunch');
let gotSingleInstanceLock = IS_CLEANUP_MODE ? true : app.requestSingleInstanceLock();
const shouldAbortAsDuplicate = !gotSingleInstanceLock && !IS_UPDATE_RELAUNCH;
if (shouldAbortAsDuplicate) {
  app.quit();
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILTIN_DIST_DIR = path.resolve(__dirname, 'dist');
const FLATPAK_DIR = fs.existsSync(path.resolve(__dirname, 'flatpak'))
  ? path.resolve(__dirname, 'flatpak')
  : BUILTIN_DIST_DIR;
const BUILTIN_API_SERVER_PATH = path.resolve(__dirname, 'api-server.cjs');
const require = createRequire(import.meta.url);

function readBuiltinMeta() {
  try {
    const pkgPath = path.resolve(__dirname, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      return {
        appVersion: typeof pkg.version === 'string' ? pkg.version : '1.0.0',
        nativeVersion: typeof pkg.nativeVersion === 'string' ? pkg.nativeVersion : '1.0.0',
        builtinRepo:
          typeof pkg.githubRepo === 'string' && pkg.githubRepo.trim()
            ? pkg.githubRepo.trim()
            : 'LocalEClown/Couch_Cast',
      };
    }
  } catch {
    // ignore package metadata errors
  }
  return { appVersion: '1.0.0', nativeVersion: '1.0.0', builtinRepo: 'LocalEClown/Couch_Cast' };
}

const BUILTIN_META = readBuiltinMeta();

function getUpdatesPaths() {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const root = path.join(xdgConfig, 'couchcast', 'updates');
  return {
    root,
    pointerFile: path.join(root, 'active.json'),
    versionsDir: path.join(root, 'versions'),
    handoffFile: path.join(root, 'splash-handoff.json'),
  };
}

function sanitizeSplashVer(raw, fallback = '1.0.0') {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  return /^[0-9A-Za-z._-]{1,32}$/.test(cleaned) ? cleaned : fallback;
}

function writeSplashHandoff(fromVersion, toVersion) {
  const { root, handoffFile } = getUpdatesPaths();
  try {
    fs.mkdirSync(root, { recursive: true });
    const record = {
      fromVersion: sanitizeSplashVer(fromVersion),
      toVersion: sanitizeSplashVer(toVersion, sanitizeSplashVer(fromVersion)),
      pid: process.pid,
      createdAt: Date.now(),
      ready: false,
    };
    const tmp = `${handoffFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, handoffFile);
  } catch (err) {
    logElectronError('updates.writeSplashHandoff', err);
  }
}

function readSplashHandoff() {
  const { handoffFile } = getUpdatesPaths();
  try {
    if (!fs.existsSync(handoffFile)) return null;
    const raw = JSON.parse(fs.readFileSync(handoffFile, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    return raw;
  } catch {
    return null;
  }
}

function clearSplashHandoff() {
  const { handoffFile } = getUpdatesPaths();
  try {
    fs.rmSync(handoffFile, { force: true });
  } catch {
    // ignore cleanup errors
  }
}

function buildNativeSplashHtml(fromVer, toVer) {
  const fromVersion = sanitizeSplashVer(fromVer);
  const toVersion = sanitizeSplashVer(toVer, fromVersion);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Updating CouchCast</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:#0B0E14;color:#F1F5F9;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;user-select:none}
  .wrap{position:fixed;inset:0;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0E14;padding:32px}
  .card{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;width:100%;max-width:480px;margin:0 auto}
  .spinner{width:40px;height:40px;flex-shrink:0;border-radius:9999px;border:3px solid rgba(255,255,255,0.12);border-top-color:#7C5CFF;animation:spin 0.9s linear infinite}
  h1{margin:20px 0 0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-0.01em;color:#FFFFFF;text-align:center;white-space:nowrap}
  p{margin:6px 0 0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px;line-height:20px;font-weight:400;letter-spacing:0;color:#94A3B8;text-align:center;white-space:nowrap}
  @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
</style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="spinner" aria-hidden="true"></div>
      <h1>Updating CouchCast</h1>
      <p>Restarting to v${toVersion}…</p>
    </div>
  </div>
</body>
</html>`;
}

function readUpdatePointer(pointerFile) {
  try {
    if (!fs.existsSync(pointerFile)) return null;
    const raw = JSON.parse(fs.readFileSync(pointerFile, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    return {
      activeVersion: typeof raw.activeVersion === 'string' ? raw.activeVersion : null,
      pendingVersion: typeof raw.pendingVersion === 'string' ? raw.pendingVersion : null,
      previousVersion: typeof raw.previousVersion === 'string' ? raw.previousVersion : null,
      bootAttempts: typeof raw.bootAttempts === 'number' ? raw.bootAttempts : 0,
      repo: typeof raw.repo === 'string' ? raw.repo : '',
      lastRollbackReason: typeof raw.lastRollbackReason === 'string' ? raw.lastRollbackReason : null,
      activeCommitSha: typeof raw.activeCommitSha === 'string' ? raw.activeCommitSha : null,
      pendingCommitSha: typeof raw.pendingCommitSha === 'string' ? raw.pendingCommitSha : null,
    };
  } catch {
    return null;
  }
}

function writeUpdatePointer(pointerFile, root, state) {
  try {
    fs.mkdirSync(root, { recursive: true });
    const tmp = `${pointerFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, pointerFile);
  } catch (err) {
    logElectronError('updates.writePointer', err);
  }
}

function versionBundleIsValid(versionsDir, version) {
  if (!version || typeof version !== 'string') return false;
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) return false;
  const resolvedRoot = path.resolve(versionsDir);
  const dir = path.resolve(resolvedRoot, version);
  if (!dir.startsWith(resolvedRoot + path.sep)) return false;
  return (
    fs.existsSync(path.join(dir, 'dist', 'index.html')) &&
    fs.existsSync(path.join(dir, 'api-server.cjs'))
  );
}

function resolveActiveBootPayload() {
  const { root, pointerFile, versionsDir } = getUpdatesPaths();
  const pointer = readUpdatePointer(pointerFile);
  if (!pointer) {
    return {
      distDir: BUILTIN_DIST_DIR,
      apiServerPath: BUILTIN_API_SERVER_PATH,
      activeOverrideVersion: null,
      pointerState: null,
    };
  }

  let next = { ...pointer };

  if (next.pendingVersion && versionBundleIsValid(versionsDir, next.pendingVersion)) {
    next.previousVersion =
      next.activeVersion && next.activeVersion !== next.pendingVersion
        ? next.activeVersion
        : next.previousVersion;
    next.activeVersion = next.pendingVersion;
    next.pendingVersion = null;
    if (next.pendingCommitSha) {
      next.activeCommitSha = next.pendingCommitSha;
      next.pendingCommitSha = null;
    }
    next.bootAttempts = 0;
    next.lastRollbackReason = null;
  }

  if (next.activeVersion) {
    if (!versionBundleIsValid(versionsDir, next.activeVersion) || next.bootAttempts >= 2) {
      const broken = next.activeVersion;
      const fallback =
        next.previousVersion &&
        next.previousVersion !== broken &&
        versionBundleIsValid(versionsDir, next.previousVersion)
          ? next.previousVersion
          : null;
      next.activeVersion = fallback;
      next.previousVersion = null;
      next.pendingVersion = null;
      next.bootAttempts = 0;
      next.lastRollbackReason = `Rolled back broken bundle v${broken}`;
    }
  }

  if (next.activeVersion) {
    next.bootAttempts = (next.bootAttempts || 0) + 1;
    writeUpdatePointer(pointerFile, root, next);
    const activeDir = path.join(versionsDir, next.activeVersion);
    return {
      distDir: path.join(activeDir, 'dist'),
      apiServerPath: path.join(activeDir, 'api-server.cjs'),
      activeOverrideVersion: next.activeVersion,
      pointerState: next,
    };
  }

  writeUpdatePointer(pointerFile, root, next);
  return {
    distDir: BUILTIN_DIST_DIR,
    apiServerPath: BUILTIN_API_SERVER_PATH,
    activeOverrideVersion: null,
    pointerState: next,
  };
}

function markBootHealthy(activeOverrideVersion) {
  if (!activeOverrideVersion) return;
  const { root, pointerFile } = getUpdatesPaths();
  const pointer = readUpdatePointer(pointerFile);
  if (!pointer) return;
  if (pointer.activeVersion === activeOverrideVersion && pointer.bootAttempts !== 0) {
    writeUpdatePointer(pointerFile, root, { ...pointer, bootAttempts: 0 });
  }
}

function rollbackOverrideOnFailure(brokenVersion, err) {
  logElectronError('updates.overrideBootFailed', err, { brokenVersion });
  const { root, pointerFile, versionsDir } = getUpdatesPaths();
  const pointer = readUpdatePointer(pointerFile);
  if (!pointer) return;
  const fallback =
    pointer.previousVersion &&
    pointer.previousVersion !== brokenVersion &&
    versionBundleIsValid(versionsDir, pointer.previousVersion)
      ? pointer.previousVersion
      : null;
  writeUpdatePointer(pointerFile, root, {
    ...pointer,
    activeVersion: fallback,
    previousVersion: null,
    pendingVersion: null,
    bootAttempts: 0,
    lastRollbackReason: `Auto-restored after bundle v${brokenVersion} failed to start`,
  });
}

// Enable Fedora Wayland Ozone, VA-API 1080p60 hardware decode, GPU rasterization,
// and autoplay automatically even when launched directly by double-clicking.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
app.commandLine.appendSwitch(
  'enable-features',
  'UseOzonePlatform,VaapiVideoDecodeLinuxGL,VaapiIgnoreDriverChecks,CanvasOopRasterization'
);
app.commandLine.appendSwitch('disable-features', 'UseChromeOSDirectVideoDecoder');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
};

function logElectronError(operation, error, context) {
  console.error(
    `[CouchCast:Electron:${operation}]`,
    error instanceof Error ? error.message : String(error),
    {
      timestamp: new Date().toISOString(),
      ...(context ? { context } : {}),
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
    }
  );
}

const PREFERRED_LOCAL_PORT = 41937;

function startStaticFallbackServer(distDir, preferredPort = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqPath = (req.url || '/').split('?')[0];
        const normalized = path.normalize(reqPath === '/' ? '/index.html' : reqPath);
        let filePath = path.resolve(distDir, `.${normalized}`);

        if (!filePath.startsWith(distDir + path.sep) || !fs.existsSync(filePath)) {
          filePath = path.join(distDir, 'index.html');
        }

        const ext = path.extname(filePath).toLowerCase();
        const stream = fs.createReadStream(filePath);
        stream.on('error', (err) => {
          logElectronError('staticServer.readStream', err, { filePath });
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          }
          res.end('Internal server error');
        });
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        stream.pipe(res);
      } catch (error) {
        logElectronError('staticServer.request', error, { url: req.url });
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        }
        res.end('Internal server error');
      }
    });

    let attemptedFallback = false;
    server.on('error', (error) => {
      if (preferredPort > 0 && !attemptedFallback && error?.code === 'EADDRINUSE') {
        attemptedFallback = true;
        server.listen(0, '127.0.0.1');
        return;
      }
      logElectronError('staticServer.listen', error);
      reject(error);
    });

    server.on('listening', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 3000 });
    });

    server.listen(preferredPort > 0 ? preferredPort : 0, '127.0.0.1');
  });
}

let blockerId = null;
let localServer = null;
let mainWindowRef = null;
let currentAppOrigin = '';
let isHotSwapping = false;

function buildCleanAppImageRelaunchArgs() {
  const appDir = process.env.APPDIR ? path.resolve(process.env.APPDIR) : null;
  const builtinDir = path.resolve(__dirname);
  return process.argv.slice(1).filter((arg) => {
    if (!arg) return false;
    if (arg === '--reset-data' || arg === '--uninstall-cleanup' || arg === '--update-relaunch') return false;
    if (arg.startsWith('--watch=') || arg.startsWith('--channel=') || /^couchcast:\/\//i.test(arg)) return false;
    if (arg.startsWith('/tmp/.mount_')) return false;
    if (arg === builtinDir || arg.startsWith(builtinDir + path.sep)) return false;
    if (appDir && (arg === appDir || arg.startsWith(appDir + path.sep))) return false;
    return true;
  });
}

function focusAndRouteWatchTarget(login) {
  const cleanLogin = normalizeWatchLogin(login);
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    try {
      if (mainWindowRef.isMinimized()) {
        mainWindowRef.restore();
      }
      if (!mainWindowRef.isFullScreen()) {
        mainWindowRef.setFullScreen(true);
      }
      mainWindowRef.show();
      mainWindowRef.focus();
      if (cleanLogin) {
        void mainWindowRef.webContents
          .executeJavaScript(
            `window.dispatchEvent(new CustomEvent('couchcast:open-watch', { detail: { login: ${JSON.stringify(cleanLogin)} } }));`,
            true
          )
          .catch((err) => logElectronError('deeplink.dispatchWatch', err));
      }
    } catch (err) {
      logElectronError('deeplink.focusWindow', err);
    }
  } else if (cleanLogin) {
    pendingWatchLogin = cleanLogin;
  }
}

app.on('second-instance', (_event, commandLine) => {
  const targetLogin = extractWatchLoginFromArgv(commandLine);
  focusAndRouteWatchTarget(targetLogin);
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  const targetLogin = parseWatchTargetArg(url);
  focusAndRouteWatchTarget(targetLogin);
});

async function openNativeSplashWindow(fromVersion, toVersion) {
  try {
    const bounds =
      mainWindowRef && !mainWindowRef.isDestroyed() ? mainWindowRef.getBounds() : undefined;
    const isFullscreen =
      mainWindowRef && !mainWindowRef.isDestroyed() ? mainWindowRef.isFullScreen() : true;
    const splashWin = new BrowserWindow({
      ...(bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : {}),
      fullscreen: isFullscreen,
      center: true,
      useContentSize: true,
      frame: false,
      transparent: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      backgroundColor: '#0B0E14',
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    splashWin.setAlwaysOnTop(true, 'screen-saver');

    const html = buildNativeSplashHtml(fromVersion, toVersion);
    const loadPromise = splashWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await Promise.race([
      loadPromise.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);

    if (!splashWin.isDestroyed()) {
      splashWin.setAlwaysOnTop(true, 'screen-saver');
      splashWin.showInactive();
    }
    return splashWin;
  } catch (err) {
    logElectronError('updates.openNativeSplashWindow', err);
    return null;
  }
}

async function fallbackRelaunchProcess(opts = {}) {
  const fromVersion = opts.fromVersion || currentRunningVersion || BUILTIN_META.appVersion;
  const toVersion = opts.toVersion || fromVersion;
  const splashWin =
    opts.existingSplashWin && !opts.existingSplashWin.isDestroyed()
      ? opts.existingSplashWin
      : await openNativeSplashWindow(fromVersion, toVersion);

  writeSplashHandoff(fromVersion, toVersion);

  try {
    if (localServer) {
      localServer.closeAllConnections?.();
      await new Promise((resolve) => {
        localServer.close(() => resolve());
        setTimeout(resolve, 250);
      });
      localServer = null;
    }
  } catch {
    // ignore close errors
  }

  const relaunchArgs = [...buildCleanAppImageRelaunchArgs(), '--update-relaunch'];
  const rawAppImage = (process.env.APPIMAGE || '').trim();

  // Release the single-instance lock BEFORE spawning the new process so it can boot
  // and render its splash cleanly while this window keeps the old splash on top.
  try {
    app.releaseSingleInstanceLock();
  } catch {
    // ignore if unavailable
  }

  let spawned = false;
  if (rawAppImage) {
    try {
      const appImagePath = path.resolve(rawAppImage);
      if (fs.existsSync(appImagePath) && fs.statSync(appImagePath).isFile()) {
        const cleanEnv = { ...process.env };
        delete cleanEnv.APPDIR;
        delete cleanEnv.ARGV0;
        delete cleanEnv.OWD;
        const child = spawn(appImagePath, relaunchArgs, {
          detached: true,
          stdio: 'ignore',
          env: cleanEnv,
        });
        child.once('error', (err) => {
          logElectronError('updates.spawnAppImageFallbackError', err);
          try {
            app.relaunch({ args: relaunchArgs });
          } catch {
            // ignore fallback error
          }
        });
        child.unref();
        spawned = true;
      }
    } catch (err) {
      logElectronError('updates.spawnAppImageFallback', err);
    }
  }

  if (!spawned) {
    app.relaunch({ args: relaunchArgs });
  }

  const startedAt = Date.now();
  const maxWaitMs = 20_000;
  const pollTimer = setInterval(() => {
    const handoff = readSplashHandoff();
    const timedOut = Date.now() - startedAt >= maxWaitMs;
    if ((handoff && handoff.ready) || timedOut) {
      clearInterval(pollTimer);
      setTimeout(
        () => {
          clearSplashHandoff();
          try {
            if (splashWin && !splashWin.isDestroyed()) {
              splashWin.close();
            }
          } catch {
            // ignore splash close errors
          }
          app.exit(0);
        },
        handoff && handoff.ready ? 180 : 0
      );
    }
  }, 80);
}

let currentRunningVersion = BUILTIN_META.appVersion;
let isQuittingApp = false;

async function quitApplicationNow() {
  if (isQuittingApp) return;
  isQuittingApp = true;
  try {
    if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
      powerSaveBlocker.stop(blockerId);
      blockerId = null;
    }
  } catch (error) {
    logElectronError('app.quitStopPowerSave', error);
  }

  try {
    if (localServer) {
      const srv = localServer;
      localServer = null;
      srv.closeAllConnections?.();
      await new Promise((resolve) => {
        srv.close(() => resolve());
        setTimeout(resolve, 250);
      });
    }
  } catch (error) {
    logElectronError('app.quitCloseServer', error);
  }

  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
  } catch (error) {
    logElectronError('app.quitDestroyWindows', error);
  }

  app.exit(0);
}

async function applyUpdateInPlaceOrRelaunch() {
  if (isHotSwapping) return;
  if (!mainWindowRef || mainWindowRef.isDestroyed()) {
    await fallbackRelaunchProcess();
    return;
  }

  isHotSwapping = true;
  const fromVersion = currentRunningVersion || BUILTIN_META.appVersion;
  let splashWin = null;
  let nextToVersion = fromVersion;
  try {
    const nextPayload = resolveActiveBootPayload();
    const toVersion = nextPayload.activeOverrideVersion || BUILTIN_META.appVersion;
    nextToVersion = toVersion;
    splashWin = await openNativeSplashWindow(fromVersion, toVersion);

    if (nextPayload.apiServerPath && fs.existsSync(nextPayload.apiServerPath)) {
      try {
        const resolvedModule = require.resolve(nextPayload.apiServerPath);
        delete require.cache[resolvedModule];
      } catch {
        // ignore cache eviction errors
      }
    }

    const prevServer = localServer;
    if (prevServer) {
      try {
        prevServer.closeAllConnections?.();
        await new Promise((resolve) => {
          prevServer.close(() => resolve());
          setTimeout(resolve, 250);
        });
      } catch {
        // ignore close errors on previous server
      }
      localServer = null;
    }

    const { server: nextServer, port: nextPort } = await startBackend(nextPayload, {
      preferredPort: PREFERRED_LOCAL_PORT,
    });
    localServer = nextServer;
    currentAppOrigin = `http://127.0.0.1:${nextPort}`;
    currentRunningVersion = toVersion;

    const handoffUrl = new URL(`${currentAppOrigin}/`);
    handoffUrl.searchParams.set('updatedFrom', fromVersion);
    handoffUrl.searchParams.set('updatedTo', toVersion);

    await mainWindowRef.webContents.session.clearCache().catch(() => undefined);
    await mainWindowRef.loadURL(handoffUrl.toString());
    markBootHealthy(nextPayload.activeOverrideVersion);

    // Wait briefly so React paints the solid completed splash overlay before lifting the native splash cover
    await new Promise((resolve) => setTimeout(resolve, 320));
    if (splashWin && !splashWin.isDestroyed()) {
      splashWin.close();
      splashWin = null;
    }
  } catch (error) {
    logElectronError('updates.hotSwapFailed', error);
    await fallbackRelaunchProcess({
      fromVersion,
      toVersion: nextToVersion,
      existingSplashWin: splashWin,
    });
  } finally {
    isHotSwapping = false;
  }
}

async function startBackend(payload, opts = {}) {
  const preferredPort =
    typeof opts.preferredPort === 'number' ? opts.preferredPort : PREFERRED_LOCAL_PORT;
  const onRequestRelaunch = () => {
    void applyUpdateInPlaceOrRelaunch();
  };
  const onRequestQuit = () => {
    void quitApplicationNow();
  };

  if (fs.existsSync(payload.apiServerPath)) {
    try {
      const mod = require(payload.apiServerPath);
      if (typeof mod?.startElectronBackend === 'function') {
        return await mod.startElectronBackend({
          distDir: payload.distDir,
          flatpakDir: FLATPAK_DIR,
          builtinAppDir: __dirname,
          host: '127.0.0.1',
          port: 0,
          preferredPort,
          currentVersion: payload.activeOverrideVersion || BUILTIN_META.appVersion,
          nativeVersion: BUILTIN_META.nativeVersion,
          activeOverrideVersion: payload.activeOverrideVersion,
          builtinRepo: BUILTIN_META.builtinRepo,
          supportsHotSwap: true,
          onRequestRelaunch,
          onRequestQuit,
        });
      }
    } catch (error) {
      logElectronError('backend.loadApiServer', error, {
        activeOverrideVersion: payload.activeOverrideVersion,
      });
      if (payload.activeOverrideVersion) {
        rollbackOverrideOnFailure(payload.activeOverrideVersion, error);
        return startBackend(
          {
            distDir: BUILTIN_DIST_DIR,
            apiServerPath: BUILTIN_API_SERVER_PATH,
            activeOverrideVersion: null,
          },
          { preferredPort }
        );
      }
    }
  }
  return startStaticFallbackServer(payload.distDir, preferredPort);
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  try {
    if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
      powerSaveBlocker.stop(blockerId);
    }
    if (localServer) {
      localServer.close();
      localServer = null;
    }
  } catch (error) {
    logElectronError('app.willQuit', error);
  }
});

app
  .whenReady()
  .then(async () => {
    try {
      if (shouldAbortAsDuplicate) {
        return;
      }
      if (!gotSingleInstanceLock && IS_UPDATE_RELAUNCH) {
        const deadline = Date.now() + 15_000;
        while (!gotSingleInstanceLock && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          gotSingleInstanceLock = app.requestSingleInstanceLock();
        }
        if (!gotSingleInstanceLock) {
          logElectronError('app.updateRelaunchLockTimeout', new Error('Timed out waiting for single-instance lock'));
          app.quit();
          return;
        }
      }
      if (IS_CLEANUP_MODE) {
        await session.defaultSession.clearStorageData().catch(() => undefined);
        await session.defaultSession.clearCache().catch(() => undefined);
        const userDataDir = app.getPath('userData');
        if (userDataDir && fs.existsSync(userDataDir)) {
          fs.rmSync(userDataDir, { recursive: true, force: true });
        }
        const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
        const prefsFile = path.join(xdgConfig, 'couchcast', 'preferences.json');
        if (fs.existsSync(prefsFile)) {
          fs.rmSync(prefsFile, { force: true });
        }
        console.log('[CouchCast:Electron] Cleared all saved local data and cache.');
        app.exit(0);
        return;
      }

      blockerId = powerSaveBlocker.start('prevent-display-sleep');
      const bootPayload = resolveActiveBootPayload();
      currentRunningVersion = bootPayload.activeOverrideVersion || BUILTIN_META.appVersion;
      const { server, port } = await startBackend(bootPayload, {
        preferredPort: PREFERRED_LOCAL_PORT,
      });
      localServer = server;

      currentAppOrigin = `http://127.0.0.1:${port}`;
      const mainWindow = new BrowserWindow({
        width: 1920,
        height: 1080,
        fullscreen: true,
        autoHideMenuBar: true,
        backgroundColor: '#0B0E14',
        title: 'CouchCast — 10-Foot Twitch TV',
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      mainWindowRef = mainWindow;
      const syncRendererWindowFocus = (explicitFocused) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const focused =
          typeof explicitFocused === 'boolean'
            ? explicitFocused
            : mainWindow.isFocused() && mainWindow.isVisible() && !mainWindow.isMinimized();
        void mainWindow.webContents
          .executeJavaScript(
            `window.__COUCHCAST_WINDOW_FOCUSED__ = ${focused ? 'true' : 'false'}; window.dispatchEvent(new CustomEvent('couchcast:window-focus', { detail: { focused: ${focused ? 'true' : 'false'} } }));`,
            true
          )
          .catch(() => undefined);
      };

      mainWindow.on('focus', () => syncRendererWindowFocus(true));
      mainWindow.on('blur', () => syncRendererWindowFocus(false));
      mainWindow.on('minimize', () => syncRendererWindowFocus(false));
      mainWindow.on('hide', () => syncRendererWindowFocus(false));
      mainWindow.on('restore', () => syncRendererWindowFocus());
      mainWindow.on('show', () => syncRendererWindowFocus());
      mainWindow.webContents.on('did-finish-load', () => syncRendererWindowFocus());

      mainWindow.on('closed', () => {
        if (mainWindowRef === mainWindow) {
          mainWindowRef = null;
        }
      });

      mainWindow.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'F11') {
          event.preventDefault();
          mainWindow.setFullScreen(!mainWindow.isFullScreen());
        }
      });

      mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if ((currentAppOrigin && url.startsWith(currentAppOrigin)) || url.startsWith('https://id.twitch.tv/')) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 560,
              height: 760,
              autoHideMenuBar: true,
              backgroundColor: '#0B0E14',
              webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
              },
            },
          };
        }
        if (url.startsWith('https://')) {
          void shell.openExternal(url).catch((err) => logElectronError('shell.openExternal', err));
        }
        return { action: 'deny' };
      });

      try {
        app.setAsDefaultProtocolClient('couchcast');
      } catch {
        // ignore protocol client registration warnings on Wayland
      }

      const initialUrl = new URL(`${currentAppOrigin}/`);
      if (pendingWatchLogin) {
        initialUrl.searchParams.set('watch', pendingWatchLogin);
        pendingWatchLogin = null;
      }
      await mainWindow.loadURL(initialUrl.toString());
      markBootHealthy(bootPayload.activeOverrideVersion);
    } catch (error) {
      logElectronError('app.startup', error);
      app.quit();
    }
  })
  .catch((error) => {
    logElectronError('app.whenReady', error);
    app.quit();
  });
