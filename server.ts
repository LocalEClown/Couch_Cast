import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './src/server/createApiApp.ts';
import { logOperationError } from './src/utils/errorLogger.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FLATPAK_DIR = path.resolve(__dirname, 'flatpak');
const DIST_DIR = path.resolve(__dirname, 'dist');
const LINUX_APPIMAGE_PATH = path.resolve(__dirname, 'CouchCast-x86_64.AppImage');
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {
      version?: string;
    };
    if (typeof pkg.version === 'string' && pkg.version.trim() && pkg.version !== '0.0.0') {
      return pkg.version.trim().replace(/^v/i, '');
    }
  } catch {
    // ignore read error
  }
  return '1.0.0';
}

async function startServer() {
  const app = createApiApp({
    flatpakDir: FLATPAK_DIR,
    linuxAppImagePath: LINUX_APPIMAGE_PATH,
    runtimeMode: 'web',
    currentVersion: readPackageVersion(),
    nativeVersion: readPackageVersion(),
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (IS_PROD && fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      try {
        res.sendFile(path.join(DIST_DIR, 'index.html'));
      } catch (error: unknown) {
        logOperationError('server.sendIndex', error);
        res.status(500).send('Unable to serve application.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      logOperationError('server.unhandledMiddlewareError', err, {
        method: req.method,
        path: req.path,
      });
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error.' });
      }
    }
  );

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CouchCast 10-Foot TV server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  logOperationError('server.startup', err);
  process.exit(1);
});
