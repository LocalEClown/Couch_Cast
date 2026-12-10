import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const RELEASE_DIR = path.join(ROOT_DIR, 'build', 'release-bundle');
const SKIP_VITE = process.argv.includes('--skip-vite');

function readPackageVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    if (typeof raw.version === 'string' && raw.version.trim() && raw.version !== '0.0.0') {
      return raw.version.trim().replace(/^v/i, '');
    }
  } catch {
    // ignore read error
  }
  return '1.0.0';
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

  console.log('[CouchCast:Bundle] Building Vite production web bundle (dist/)...');
  execFileSync(process.execPath, [viteEntry, 'build'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
}

function writeAscii(target, offset, value, maxLength) {
  const bytes = Buffer.from(value, 'utf8');
  const len = Math.min(bytes.length, maxLength);
  bytes.copy(target, offset, 0, len);
}

function writeOctal(target, offset, value, width) {
  const octal = value.toString(8).padStart(width - 1, '0');
  writeAscii(target, offset, `${octal}\0`, width);
}

function buildUstarTar(entries) {
  const blocks = [];
  const mtime = Math.floor(Date.now() / 1000);

  for (const entry of entries) {
    const clean = entry.name.replace(/^\/+/, '');
    let namePart = clean;
    let prefixPart = '';
    if (Buffer.byteLength(clean, 'utf8') > 99) {
      const slashIdx = clean.lastIndexOf('/');
      if (slashIdx > 0 && clean.length - slashIdx - 1 <= 99) {
        prefixPart = clean.slice(0, slashIdx);
        namePart = clean.slice(slashIdx + 1);
      }
    }

    const data = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content;
    const header = Buffer.alloc(512);
    writeAscii(header, 0, namePart, 100);
    writeOctal(header, 100, entry.mode ?? 0o644, 8);
    writeOctal(header, 108, 0, 8);
    writeOctal(header, 116, 0, 8);
    writeOctal(header, 124, data.byteLength, 12);
    writeOctal(header, 136, mtime, 12);
    header.fill(0x20, 148, 156);
    header[156] = 0x30;
    writeAscii(header, 257, 'ustar\0', 6);
    writeAscii(header, 263, '00', 2);
    writeAscii(header, 265, 'couchcast', 32);
    writeAscii(header, 297, 'couchcast', 32);
    if (prefixPart) {
      writeAscii(header, 345, prefixPart, 155);
    }

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) checksum += header[i];
    writeAscii(header, 148, `${checksum.toString(8).padStart(6, '0')}\0 `, 8);
    blocks.push(header);

    if (data.byteLength > 0) {
      const paddedLen = Math.ceil(data.byteLength / 512) * 512;
      const body = Buffer.alloc(paddedLen);
      data.copy(body, 0);
      blocks.push(body);
    }
  }

  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

function collectFilesRecursive(dir, archivePrefix) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = `${archivePrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full, rel));
    } else if (entry.isFile()) {
      results.push({
        name: rel,
        content: fs.readFileSync(full),
        mode: 0o644,
      });
    }
  }
  return results;
}

async function buildReleaseBundle() {
  ensureViteDistBuilt();

  fs.rmSync(RELEASE_DIR, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  const version = (process.env.COUCHCAST_RELEASE_VERSION || readPackageVersion()).replace(/^v/i, '');
  const minNativeVersion = (process.env.COUCHCAST_MIN_NATIVE_VERSION || '1.0.0').replace(/^v/i, '');
  const apiServerOut = path.join(RELEASE_DIR, 'api-server.cjs');

  console.log(`[CouchCast:Bundle] Bundling standalone API server for v${version}...`);
  await esbuild.build({
    entryPoints: [path.join(ROOT_DIR, 'src', 'server', 'electronServer.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: apiServerOut,
    logLevel: 'warning',
  });

  const manifestObj = {
    version,
    minNativeVersion,
    builtAt: new Date().toISOString(),
  };

  const watcherSrc = path.join(ROOT_DIR, 'flatpak', 'couchcast-live-watcher.mjs');
  const entries = [
    { name: 'manifest.json', content: JSON.stringify(manifestObj, null, 2) + '\n', mode: 0o644 },
    { name: 'api-server.cjs', content: fs.readFileSync(apiServerOut), mode: 0o755 },
    ...(fs.existsSync(watcherSrc)
      ? [{ name: 'flatpak/couchcast-live-watcher.mjs', content: fs.readFileSync(watcherSrc), mode: 0o755 }]
      : []),
    ...collectFilesRecursive(DIST_DIR, 'dist'),
  ];

  const tarBuf = buildUstarTar(entries);
  const gzBuf = zlib.gzipSync(tarBuf, { level: 9 });
  const sha256 = crypto.createHash('sha256').update(gzBuf).digest('hex');

  const bundleOut = path.join(RELEASE_DIR, 'couchcast-bundle.tar.gz');
  const shaOut = path.join(RELEASE_DIR, 'couchcast-bundle.sha256');
  const metaOut = path.join(RELEASE_DIR, 'couchcast-bundle.json');

  fs.writeFileSync(bundleOut, gzBuf);
  fs.writeFileSync(shaOut, `${sha256}  couchcast-bundle.tar.gz\n`, 'utf8');
  fs.writeFileSync(
    metaOut,
    JSON.stringify({ ...manifestObj, sha256, sizeBytes: gzBuf.byteLength }, null, 2) + '\n',
    'utf8'
  );
  fs.rmSync(apiServerOut, { force: true });

  const sizeMb = (gzBuf.byteLength / (1024 * 1024)).toFixed(2);
  console.log(`[CouchCast:Bundle] Ready in build/release-bundle/:`);
  console.log(`  - couchcast-bundle.tar.gz (${sizeMb} MB)`);
  console.log(`  - couchcast-bundle.sha256 (${sha256})`);
  console.log(`  - couchcast-bundle.json`);
}

buildReleaseBundle().catch((err) => {
  console.error('[CouchCast:Bundle] Failed:', err);
  process.exit(1);
});
