import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeSplashVersion } from '../utils/updateSplash.ts';
import {
  sanitizeUpdateResumeStream,
  UPDATE_RESUME_MAX_AGE_MS,
  type UpdateResumeStream,
} from '../utils/updateResumeStream.ts';

export interface UpdateHandoffRecord {
  fromVersion: string;
  toVersion: string;
  pid: number;
  createdAt: number;
  ready: boolean;
  readyAt?: number;
}

const HANDOFF_MAX_AGE_MS = 30_000;

export function getUpdateHandoffFilePath(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'couchcast', 'updates', 'splash-handoff.json');
}

export function getUpdateResumeStreamFilePath(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'couchcast', 'updates', 'resume-stream.json');
}

export function writeUpdateResumeStream(stream: UpdateResumeStream | null): void {
  const filePath = getUpdateResumeStreamFilePath();
  try {
    if (!stream) {
      fs.rmSync(filePath, { force: true });
      return;
    }
    const clean = sanitizeUpdateResumeStream(stream);
    if (!clean) {
      fs.rmSync(filePath, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    // ignore resume-stream write errors
  }
}

export function consumeActiveUpdateResumeStream(
  maxAgeMs = UPDATE_RESUME_MAX_AGE_MS
): UpdateResumeStream | null {
  const filePath = getUpdateResumeStreamFilePath();
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    try {
      fs.rmSync(filePath, { force: true });
    } catch {
      // ignore cleanup errors
    }
    return sanitizeUpdateResumeStream(raw, Date.now(), maxAgeMs);
  } catch {
    try {
      fs.rmSync(filePath, { force: true });
    } catch {
      // ignore cleanup errors
    }
    return null;
  }
}

export function writeUpdateHandoff(opts: {
  fromVersion: string;
  toVersion: string;
  pid?: number;
}): UpdateHandoffRecord {
  const filePath = getUpdateHandoffFilePath();
  const fromVersion = sanitizeSplashVersion(opts.fromVersion);
  const toVersion = sanitizeSplashVersion(opts.toVersion, fromVersion);
  const record: UpdateHandoffRecord = {
    fromVersion,
    toVersion,
    pid: typeof opts.pid === 'number' ? opts.pid : process.pid,
    createdAt: Date.now(),
    ready: false,
  };
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    // ignore handoff write errors
  }
  return record;
}

export function readActiveUpdateHandoff(maxAgeMs = HANDOFF_MAX_AGE_MS): UpdateHandoffRecord | null {
  const filePath = getUpdateHandoffFilePath();
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<UpdateHandoffRecord>;
    if (!raw || typeof raw !== 'object' || typeof raw.toVersion !== 'string') {
      return null;
    }
    const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : 0;
    if (Date.now() - createdAt > maxAgeMs) {
      try {
        fs.rmSync(filePath, { force: true });
      } catch {
        // ignore stale cleanup errors
      }
      return null;
    }
    const fromVersion = sanitizeSplashVersion(raw.fromVersion);
    const toVersion = sanitizeSplashVersion(raw.toVersion, fromVersion);
    return {
      fromVersion,
      toVersion,
      pid: typeof raw.pid === 'number' ? raw.pid : 0,
      createdAt,
      ready: Boolean(raw.ready),
      readyAt: typeof raw.readyAt === 'number' ? raw.readyAt : undefined,
    };
  } catch {
    return null;
  }
}

export function markUpdateHandoffReady(): boolean {
  const filePath = getUpdateHandoffFilePath();
  const current = readActiveUpdateHandoff();
  if (!current) return false;
  if (current.ready) return true;
  try {
    const next: UpdateHandoffRecord = {
      ...current,
      ready: true,
      readyAt: Date.now(),
    };
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

export function clearUpdateHandoff(): void {
  const filePath = getUpdateHandoffFilePath();
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // ignore cleanup errors
  }
}
