import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiApp } from './createApiApp.ts';
import { logOperationError } from '../utils/errorLogger.ts';
import { resolveDesktopEnvCandidates } from '../utils/twitchAuth.ts';
import { injectUpdateSplashHtml } from '../utils/updateSplash.ts';
import { markUpdateHandoffReady, readActiveUpdateHandoff } from './updateHandoff.ts';

function loadDesktopEnvFiles(opts?: {
  extraAppDir?: string;
  builtinAppDir?: string;
  flatpakDir?: string;
}) {
  const candidates = resolveDesktopEnvCandidates({
    cwd: process.cwd(),
    appImagePath: process.env.APPIMAGE,
    xdgConfigHome: process.env.XDG_CONFIG_HOME,
    homeDir: os.homedir(),
    moduleDir: typeof __dirname === 'string' ? __dirname : undefined,
    extraAppDir: opts?.extraAppDir,
    builtinAppDir: opts?.builtinAppDir,
    flatpakDir: opts?.flatpakDir,
    resourcesPath: typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined,
  });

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
  builtinAppDir?: string;
  port?: number;
  preferredPort?: number;
  host?: string;
  currentVersion?: string;
  nativeVersion?: string;
  activeOverrideVersion?: string | null;
  builtinRepo?: string;
  supportsHotSwap?: boolean;
  onRequestRelaunch?: () => void;
  onRequestQuit?: () => void;
}

export function startElectronBackend(
  options: StartElectronServerOptions
): Promise<{ server: http.Server; port: number }> {
  const {
    distDir,
    flatpakDir = distDir,
    builtinAppDir,
    port = 0,
    preferredPort = 0,
    host = '127.0.0.1',
    currentVersion,
    nativeVersion,
    activeOverrideVersion,
    builtinRepo,
    supportsHotSwap,
    onRequestRelaunch,
    onRequestQuit,
  } = options;
  loadDesktopEnvFiles({
    extraAppDir: distDir ? path.dirname(distDir) : undefined,
    builtinAppDir,
    flatpakDir,
  });

  const bootHandoff = (() => {
    const active = readActiveUpdateHandoff();
    if (!active || active.pid === process.pid || active.ready) {
      return null;
    }
    return {
      fromVersion: active.fromVersion,
      toVersion: active.toVersion,
    };
  })();
  let handoffAcked = false;
  let backupReadyScheduled = false;
  let serverRef: http.Server | null = null;

  const closeServerGracefully = async () => {
    const srv = serverRef;
    if (!srv) return;
    serverRef = null;
    try {
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        setTimeout(resolve, 250);
      });
    } catch {
      // ignore close errors
    }
  };

  const app = createApiApp({
    flatpakDir,
    runtimeMode: 'electron',
    currentVersion,
    nativeVersion,
    activeOverrideVersion,
    builtinRepo,
    supportsHotSwap,
    onRequestRelaunch,
    onRequestQuit,
    onBeforeProcessExitRelaunch: closeServerGracefully,
    onHandoffAck: () => {
      handoffAcked = true;
    },
  });

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      try {
        const indexPath = path.join(distDir, 'index.html');
        if (bootHandoff && !handoffAcked) {
          const rawHtml = fs.readFileSync(indexPath, 'utf8');
          const injectedHtml = injectUpdateSplashHtml(rawHtml, bootHandoff);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.send(injectedHtml);
          if (!backupReadyScheduled) {
            backupReadyScheduled = true;
            setTimeout(() => {
              markUpdateHandoffReady();
            }, 1500);
          }
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(indexPath);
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

  const initialPort = port > 0 ? port : preferredPort > 0 ? preferredPort : 0;
  const allowEphemeralFallback = port === 0 && preferredPort > 0;

  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    serverRef = server;
    let attemptedFallback = false;

    server.on('error', (err: NodeJS.ErrnoException) => {
      if (allowEphemeralFallback && !attemptedFallback && err?.code === 'EADDRINUSE') {
        attemptedFallback = true;
        server.listen(0, host);
        return;
      }
      logOperationError('electronServer.listen', err);
      reject(err);
    });

    server.on('listening', () => {
      const addr = server.address();
      const resolvedPort = typeof addr === 'object' && addr ? addr.port : initialPort;
      resolve({ server, port: resolvedPort });
    });

    server.listen(initialPort, host);
  });
}
