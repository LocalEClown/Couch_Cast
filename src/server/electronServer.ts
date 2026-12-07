import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiApp } from './createApiApp.ts';
import { logOperationError } from '../utils/errorLogger.ts';

function loadDesktopEnvFiles(extraAppDir?: string) {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const candidates = [
    path.join(process.cwd(), '.env'),
    process.env.APPIMAGE ? path.join(path.dirname(process.env.APPIMAGE), '.env') : '',
    path.join(xdgConfig, 'couchcast', '.env'),
    path.join(os.homedir(), '.couchcast.env'),
    path.join(__dirname, '.env'),
    path.join(__dirname, '..', '.env'),
    extraAppDir ? path.join(extraAppDir, '.env') : '',
  ].filter(Boolean);

  for (const envPath of candidates) {
    try {
      if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath, override: false });
      }
    } catch {
      // ignore unreadable optional env paths
    }
  }
}

loadDesktopEnvFiles();

export interface StartElectronServerOptions {
  distDir: string;
  flatpakDir?: string;
  port?: number;
  host?: string;
  currentVersion?: string;
  nativeVersion?: string;
  activeOverrideVersion?: string | null;
  builtinRepo?: string;
  onRequestRelaunch?: () => void;
}

export function startElectronBackend(
  options: StartElectronServerOptions
): Promise<{ server: http.Server; port: number }> {
  const {
    distDir,
    flatpakDir = distDir,
    port = 0,
    host = '127.0.0.1',
    currentVersion,
    nativeVersion,
    activeOverrideVersion,
    builtinRepo,
    onRequestRelaunch,
  } = options;
  if (distDir) {
    loadDesktopEnvFiles(path.dirname(distDir));
  }
  const app = createApiApp({
    flatpakDir,
    runtimeMode: 'electron',
    currentVersion,
    nativeVersion,
    activeOverrideVersion,
    builtinRepo,
    onRequestRelaunch,
  });

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      try {
        res.sendFile(path.join(distDir, 'index.html'));
      } catch (error: unknown) {
        logOperationError('electronServer.sendIndex', error);
        if (!res.headersSent) {
          res.status(500).send('Unable to serve CouchCast application.');
        }
      }
    });
  }

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      logOperationError('electronServer.unhandledError', err, {
        method: req.method,
        path: req.path,
      });
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error.' });
      }
    }
  );

  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', (err) => {
      logOperationError('electronServer.listen', err);
      reject(err);
    });
    server.listen(port, host, () => {
      const addr = server.address();
      const resolvedPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({ server, port: resolvedPort });
    });
  });
}
