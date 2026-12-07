import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getDefaultLocalSnapshot,
  sanitizeLocalAccountSnapshot,
  type LocalAccountSnapshot,
} from '../utils/localAccountStorage.ts';
import { logOperationError } from '../utils/errorLogger.ts';

export function getUserPreferencesFilePath(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'couchcast', 'preferences.json');
}

export function loadUserPreferences(filePath?: string): {
  hasSavedState: boolean;
  snapshot: LocalAccountSnapshot;
} {
  const target = filePath || getUserPreferencesFilePath();
  try {
    if (!fs.existsSync(target)) {
      return {
        hasSavedState: false,
        snapshot: getDefaultLocalSnapshot(),
      };
    }
    const raw = fs.readFileSync(target, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      hasSavedState: true,
      snapshot: sanitizeLocalAccountSnapshot(parsed),
    };
  } catch (error: unknown) {
    logOperationError('preferences.load', error);
    return {
      hasSavedState: false,
      snapshot: getDefaultLocalSnapshot(),
    };
  }
}

export function saveUserPreferences(
  rawSnapshot: unknown,
  filePath?: string
): LocalAccountSnapshot {
  const target = filePath || getUserPreferencesFilePath();
  const clean = sanitizeLocalAccountSnapshot(rawSnapshot);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmpPath = `${target}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2) + '\n', {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, target);
  } catch (error: unknown) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    } catch {
      // ignore temp cleanup errors
    }
    throw error;
  }
  return clean;
}

export function clearUserPreferences(filePath?: string): void {
  const target = filePath || getUserPreferencesFilePath();
  try {
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
  } catch (error: unknown) {
    logOperationError('preferences.clear', error);
  }
}
