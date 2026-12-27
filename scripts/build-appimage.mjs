import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const FLATPAK_DIR = path.join(ROOT_DIR, 'flatpak');
const ELECTRON_MODULE_DIR = path.join(ROOT_DIR, 'node_modules', 'electron');
const ELECTRON_DIST_DIR = path.join(ELECTRON_MODULE_DIR, 'dist');
const STAGING_ROOT = process.env.COUCHCAST_STAGING_DIR
  ? path.resolve(process.env.COUCHCAST_STAGING_DIR)
  : path.join(os.tmpdir(), 'couchcast-appimage-build');
const APPDIR = path.join(STAGING_ROOT, `CouchCast.AppDir-${process.pid}`);
const TOOLS_DIR = path.join(ROOT_DIR, 'build', 'tools');
const APPIMAGETOOL_EXTRACTED = path.join(TOOLS_DIR, 'appimagetool-root');
const APPIMAGETOOL_RUNNER = path.join(APPIMAGETOOL_EXTRACTED, 'AppRun');
const APPIMAGETOOL_URL =
  'https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage';

const OUTPUT_APPIMAGE = process.env.COUCHCAST_APPIMAGE_OUT
  ? path.resolve(process.env.COUCHCAST_APPIMAGE_OUT)
  : path.join(ROOT_DIR, 'CouchCast-x86_64.AppImage');
const TEMP_APPIMAGE = path.join(STAGING_ROOT, `CouchCast-x86_64.AppImage.tmp-${process.pid}`);

const SKIP_VITE = process.argv.includes('--skip-vite');
const TWITCH_CLIENT_ID_RE = /^[a-z0-9]{15,40}$/i;

function resolveValidatedTwitchClientId() {
  const candidate = (process.env.TWITCH_CLIENT_ID || '').trim();
  return TWITCH_CLIENT_ID_RE.test(candidate) ? candidate : '';
}

function ensureViteDistBuilt() {
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (SKIP_VITE && fs.existsSync(indexHtml)) {
    return;
  }

  const viteEntry = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteEntry)) {
    throw new Error('Vite binary missing under node_modules/vite. Run npm install first.');
  }

  console.log('[CouchCast:AppImage] Building Vite production web bundle (dist/)...');
  execFileSync(process.execPath, [viteEntry, 'build'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });

  if (!fs.existsSync(indexHtml)) {
    throw new Error('Vite build finished without creating dist/index.html.');
  }
}

function ensureElectronRuntimeInstalled() {
  const electronBinary = path.join(ELECTRON_DIST_DIR, 'electron');
  if (fs.existsSync(electronBinary)) {
    return;
  }

  const installScript = path.join(ELECTRON_MODULE_DIR, 'install.js');
  if (!fs.existsSync(installScript)) {
    throw new Error('Electron package missing in node_modules/electron. Run npm install first.');
  }

  console.log('[CouchCast:AppImage] Downloading Electron x86_64 Linux runtime...');
  const cleanEnv = { ...process.env };
  delete cleanEnv.ELECTRON_SKIP_BINARY_DOWNLOAD;
  execFileSync(process.execPath, [installScript], {
    cwd: ROOT_DIR,
    env: cleanEnv,
    stdio: 'inherit',
  });

  if (!fs.existsSync(electronBinary)) {
    throw new Error('Failed to install Electron runtime binary.');
  }
}

function ensureAppImageTool() {
  if (fs.existsSync(APPIMAGETOOL_RUNNER)) {
    return;
  }

  console.log('[CouchCast:AppImage] Fetching appimagetool x86_64...');
  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  const rawBin = path.join(TOOLS_DIR, 'appimagetool-x86_64.AppImage');

  execFileSync('curl', ['-fsSL', APPIMAGETOOL_URL, '-o', rawBin], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  fs.chmodSync(rawBin, 0o755);

  const extractTmp = path.join(TOOLS_DIR, 'squashfs-root');
  fs.rmSync(extractTmp, { recursive: true, force: true });
  execFileSync(rawBin, ['--appimage-extract'], {
    cwd: TOOLS_DIR,
    stdio: 'ignore',
  });

  fs.rmSync(APPIMAGETOOL_EXTRACTED, { recursive: true, force: true });
  fs.renameSync(extractTmp, APPIMAGETOOL_EXTRACTED);
  fs.rmSync(rawBin, { force: true });

  if (!fs.existsSync(APPIMAGETOOL_RUNNER)) {
    throw new Error('Failed to extract appimagetool.');
  }
}

async function bundleElectronServer(outfile) {
  const entry = path.join(ROOT_DIR, 'src', 'server', 'electronServer.ts');
  if (!fs.existsSync(entry)) {
    throw new Error(`Missing Electron server entrypoint: ${entry}`);
  }

  console.log('[CouchCast:AppImage] Bundling standalone Express Twitch/BTTV API server...');
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile,
    logLevel: 'warning',
  });
}

function fixRuntimePermissions(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      fixRuntimePermissions(fullPath);
    } else if (
      entry.name === 'couchcast' ||
      entry.name === 'chrome_crashpad_handler' ||
      entry.name === 'AppRun' ||
      entry.name.endsWith('.so') ||
      entry.name.includes('.so.') ||
      entry.name.endsWith('.sh')
    ) {
      fs.chmodSync(fullPath, 0o755);
    }
  }
}

async function buildAppImage() {
  ensureViteDistBuilt();
  ensureElectronRuntimeInstalled();
  ensureAppImageTool();

  console.log('[CouchCast:AppImage] Staging CouchCast.AppDir...');
  fs.rmSync(APPDIR, { recursive: true, force: true });

  const libCouchCast = path.join(APPDIR, 'usr', 'lib', 'couchcast');
  const resourcesApp = path.join(libCouchCast, 'resources', 'app');
  const usrBin = path.join(APPDIR, 'usr', 'bin');
  const usrApps = path.join(APPDIR, 'usr', 'share', 'applications');
  const usrIcons = path.join(APPDIR, 'usr', 'share', 'icons', 'hicolor', 'scalable', 'apps');
  const usrMetainfo = path.join(APPDIR, 'usr', 'share', 'metainfo');

  fs.mkdirSync(resourcesApp, { recursive: true });
  fs.mkdirSync(usrBin, { recursive: true });
  fs.mkdirSync(usrApps, { recursive: true });
  fs.mkdirSync(usrIcons, { recursive: true });
  fs.mkdirSync(usrMetainfo, { recursive: true });

  // Copy Electron runtime into usr/lib/couchcast and rename binary to couchcast
  fs.cpSync(ELECTRON_DIST_DIR, libCouchCast, { recursive: true, force: true });
  fs.rmSync(path.join(libCouchCast, 'chrome-sandbox'), { force: true });
  fs.rmSync(path.join(libCouchCast, 'resources', 'default_app.asar'), { force: true });

  const rawElectron = path.join(libCouchCast, 'electron');
  const couchcastBin = path.join(libCouchCast, 'couchcast');
  fs.renameSync(rawElectron, couchcastBin);
  fs.chmodSync(couchcastBin, 0o755);

  // Build AppImage resources/app payload
  fs.cpSync(DIST_DIR, path.join(resourcesApp, 'dist'), { recursive: true, force: true });
  fs.copyFileSync(
    path.join(FLATPAK_DIR, 'electron-main.mjs'),
    path.join(resourcesApp, 'electron-main.mjs')
  );
  fs.cpSync(FLATPAK_DIR, path.join(resourcesApp, 'flatpak'), { recursive: true, force: true });

  await bundleElectronServer(path.join(resourcesApp, 'api-server.cjs'));

  const bundledClientId = resolveValidatedTwitchClientId();
  if (bundledClientId) {
    fs.writeFileSync(
      path.join(resourcesApp, '.env'),
      `TWITCH_CLIENT_ID=${bundledClientId}\n`,
      { mode: 0o644 }
    );
  }

  const rootPkg = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    } catch {
      return {};
    }
  })();
  const appVersion =
    typeof rootPkg.version === 'string' && rootPkg.version !== '0.0.0'
      ? rootPkg.version.trim().replace(/^v/i, '')
      : '1.0.0';
  const builtinRepo = (process.env.COUCHCAST_GITHUB_REPO || 'LocalEClown/Couch_Cast').trim();

  fs.writeFileSync(
    path.join(resourcesApp, 'package.json'),
    JSON.stringify(
      {
        name: 'couchcast',
        productName: 'CouchCast',
        version: appVersion,
        nativeVersion: appVersion,
        builtAt: new Date().toISOString(),
        ...(process.env.GITHUB_SHA ? { commitSha: process.env.GITHUB_SHA } : {}),
        ...(builtinRepo ? { githubRepo: builtinRepo } : {}),
        type: 'module',
        main: 'electron-main.mjs',
      },
      null,
      2
    ) + '\n',
    'utf8'
  );

  // Add AppRun entrypoint at AppDir root
  const appRunScript = `#!/usr/bin/env bash
set -euo pipefail
HERE="$(dirname -- "$(readlink -f -- "$0")")"
export ELECTRON_OZONE_PLATFORM_HINT="\${ELECTRON_OZONE_PLATFORM_HINT:-auto}"
exec "\${HERE}/usr/lib/couchcast/couchcast" "\${HERE}/usr/lib/couchcast/resources/app" "$@"
`;
  fs.writeFileSync(path.join(APPDIR, 'AppRun'), appRunScript, { mode: 0o755 });

  // Add Freedesktop desktop entry (root + usr/share/applications)
  const desktopContent = `[Desktop Entry]
Type=Application
Name=CouchCast
GenericName=10-Foot Twitch TV Player
Comment=Watch 1080p60 Twitch streams from the couch with translucent BetterTTV emote chat overlay
Exec=couchcast %u
Icon=org.couchcast.TwitchTV
Terminal=false
Categories=AudioVideo;Video;TV;
Keywords=Twitch;Stream;TV;BTTV;1080p;HTPC;Gamepad;
StartupNotify=true
StartupWMClass=couchcast
MimeType=x-scheme-handler/couchcast;
X-GNOME-UsesNotifications=true
X-AppImage-Name=CouchCast
`;
  fs.writeFileSync(path.join(APPDIR, 'org.couchcast.TwitchTV.desktop'), desktopContent, {
    mode: 0o644,
  });
  fs.writeFileSync(path.join(usrApps, 'org.couchcast.TwitchTV.desktop'), desktopContent, {
    mode: 0o644,
  });

  // Add usr/bin/couchcast wrapper so Exec=couchcast resolves inside AppDir
  fs.writeFileSync(
    path.join(usrBin, 'couchcast'),
    '#!/usr/bin/env bash\nHERE="$(dirname -- "$(readlink -f -- "$0")")"\nexec "${HERE}/../lib/couchcast/couchcast" "${HERE}/../lib/couchcast/resources/app" "$@"\n',
    { mode: 0o755 }
  );

  // Add SVG icon & .DirIcon + AppStream metadata
  const iconSrc = path.join(FLATPAK_DIR, 'org.couchcast.TwitchTV.svg');
  fs.copyFileSync(iconSrc, path.join(APPDIR, 'org.couchcast.TwitchTV.svg'));
  fs.copyFileSync(iconSrc, path.join(APPDIR, '.DirIcon'));
  fs.copyFileSync(iconSrc, path.join(usrIcons, 'org.couchcast.TwitchTV.svg'));

  const metainfoSrc = path.join(FLATPAK_DIR, 'org.couchcast.TwitchTV.metainfo.xml');
  if (fs.existsSync(metainfoSrc)) {
    fs.copyFileSync(metainfoSrc, path.join(usrMetainfo, 'org.couchcast.TwitchTV.appdata.xml'));
  }

  fixRuntimePermissions(APPDIR);

  console.log('[CouchCast:AppImage] Packing CouchCast-x86_64.AppImage...');
  fs.mkdirSync(STAGING_ROOT, { recursive: true });
  fs.mkdirSync(path.dirname(OUTPUT_APPIMAGE), { recursive: true });
  fs.rmSync(TEMP_APPIMAGE, { force: true });
  execFileSync(
    APPIMAGETOOL_RUNNER,
    ['--no-appstream', '--comp', 'zstd', APPDIR, TEMP_APPIMAGE],
    {
      cwd: ROOT_DIR,
      env: { ...process.env, ARCH: 'x86_64' },
      stdio: 'inherit',
    }
  );

  fs.chmodSync(TEMP_APPIMAGE, 0o755);
  try {
    fs.renameSync(TEMP_APPIMAGE, OUTPUT_APPIMAGE);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'EXDEV') {
      fs.copyFileSync(TEMP_APPIMAGE, OUTPUT_APPIMAGE);
      fs.chmodSync(OUTPUT_APPIMAGE, 0o755);
      fs.rmSync(TEMP_APPIMAGE, { force: true });
    } else {
      throw err;
    }
  }
  fs.rmSync(APPDIR, { recursive: true, force: true });

  const sizeMb = (fs.statSync(OUTPUT_APPIMAGE).size / (1024 * 1024)).toFixed(1);
  console.log(`[CouchCast:AppImage] Ready: ${path.basename(OUTPUT_APPIMAGE)} (${sizeMb} MB)`);
}

buildAppImage().catch((error) => {
  console.error('[CouchCast:AppImage] Packaging failed:', error);
  fs.rmSync(TEMP_APPIMAGE, { force: true });
  fs.rmSync(APPDIR, { recursive: true, force: true });
  process.exit(1);
});
