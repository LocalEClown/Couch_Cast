import type { ChannelVod, StreamChannel } from '../types/twitch.ts';

export interface UpdateResumeStream {
  login: string;
  displayName: string;
  title?: string;
  category?: string;
  avatarUrl?: string;
  thumbnail?: string;
  viewers?: number;
  accentColor?: string;
  vod?: ChannelVod | null;
  savedAt: number;
}

export const UPDATE_RESUME_STREAM_KEY = 'couchcast.update.resumeStream';
export const UPDATE_RESUME_MAX_AGE_MS = 2 * 60_000;

const LOGIN_RE = /^[a-z0-9_]{1,40}$/;

function sanitizeText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function sanitizeSafeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed.slice(0, 512);
  }
  return undefined;
}

function sanitizeVod(raw: unknown): ChannelVod | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  const id = sanitizeText(candidate.id, 64);
  if (!id || !/^[0-9A-Za-z_-]+$/.test(id)) return null;
  const title = sanitizeText(candidate.title, 200) || `VOD ${id}`;
  const lengthSeconds =
    typeof candidate.lengthSeconds === 'number' && Number.isFinite(candidate.lengthSeconds) && candidate.lengthSeconds >= 0
      ? Math.floor(candidate.lengthSeconds)
      : 0;
  const duration = sanitizeText(candidate.duration, 32);
  const viewCount =
    typeof candidate.viewCount === 'number' && Number.isFinite(candidate.viewCount) && candidate.viewCount >= 0
      ? Math.floor(candidate.viewCount)
      : 0;
  const publishedAt = sanitizeText(candidate.publishedAt, 64) || '';
  const thumbnailUrl = sanitizeSafeUrl(candidate.thumbnailUrl) || '';
  const gameName = sanitizeText(candidate.gameName, 120) || '';
  return {
    id,
    title,
    lengthSeconds,
    ...(duration ? { duration } : {}),
    viewCount,
    publishedAt,
    thumbnailUrl,
    gameName,
  };
}

export function createUpdateResumeStream(
  channel: StreamChannel | null | undefined,
  vod: ChannelVod | null | undefined,
  nowMs = Date.now()
): UpdateResumeStream | null {
  if (!channel) return null;
  const login = (channel.login || '').trim().toLowerCase();
  if (!LOGIN_RE.test(login)) return null;
  const displayName = sanitizeText(channel.displayName, 64) || login;
  const title = sanitizeText(channel.title, 200);
  const category = sanitizeText(channel.category, 120);
  const avatarUrl = sanitizeSafeUrl(channel.avatarUrl);
  const thumbnail = sanitizeSafeUrl(channel.thumbnail);
  const viewers =
    typeof channel.viewers === 'number' && Number.isFinite(channel.viewers) && channel.viewers >= 0
      ? Math.floor(channel.viewers)
      : undefined;
  const accentColor =
    typeof channel.accentColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(channel.accentColor.trim())
      ? channel.accentColor.trim()
      : undefined;
  const cleanVod = sanitizeVod(vod);

  return {
    login,
    displayName,
    ...(title ? { title } : {}),
    ...(category ? { category } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(thumbnail ? { thumbnail } : {}),
    ...(viewers !== undefined ? { viewers } : {}),
    ...(accentColor ? { accentColor } : {}),
    ...(cleanVod ? { vod: cleanVod } : {}),
    savedAt: nowMs,
  };
}

export function sanitizeUpdateResumeStream(
  raw: unknown,
  nowMs = Date.now(),
  maxAgeMs = UPDATE_RESUME_MAX_AGE_MS
): UpdateResumeStream | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const login = typeof obj.login === 'string' ? obj.login.trim().toLowerCase() : '';
  if (!LOGIN_RE.test(login)) return null;

  const savedAt =
    typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) ? obj.savedAt : nowMs;
  if (nowMs - savedAt > maxAgeMs || savedAt - nowMs > 30_000) {
    return null;
  }

  const displayName = sanitizeText(obj.displayName, 64) || login;
  const title = sanitizeText(obj.title, 200);
  const category = sanitizeText(obj.category, 120);
  const avatarUrl = sanitizeSafeUrl(obj.avatarUrl);
  const thumbnail = sanitizeSafeUrl(obj.thumbnail);
  const viewers =
    typeof obj.viewers === 'number' && Number.isFinite(obj.viewers) && obj.viewers >= 0
      ? Math.floor(obj.viewers)
      : undefined;
  const accentColor =
    typeof obj.accentColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.accentColor.trim())
      ? obj.accentColor.trim()
      : undefined;
  const cleanVod = sanitizeVod(obj.vod);

  return {
    login,
    displayName,
    ...(title ? { title } : {}),
    ...(category ? { category } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(thumbnail ? { thumbnail } : {}),
    ...(viewers !== undefined ? { viewers } : {}),
    ...(accentColor ? { accentColor } : {}),
    ...(cleanVod ? { vod: cleanVod } : {}),
    savedAt,
  };
}

export function persistUpdateResumeStream(stream: UpdateResumeStream | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!stream) {
      window.sessionStorage.removeItem(UPDATE_RESUME_STREAM_KEY);
      window.localStorage.removeItem(UPDATE_RESUME_STREAM_KEY);
      return;
    }
    const serialized = JSON.stringify(stream);
    window.sessionStorage.setItem(UPDATE_RESUME_STREAM_KEY, serialized);
    window.localStorage.setItem(UPDATE_RESUME_STREAM_KEY, serialized);
  } catch {
    // ignore storage quota/privacy mode failures
  }
}

export function consumeUpdateResumeStream(nowMs = Date.now()): UpdateResumeStream | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(UPDATE_RESUME_STREAM_KEY);
    window.sessionStorage.removeItem(UPDATE_RESUME_STREAM_KEY);
  } catch {
    // ignore
  }
  try {
    if (!raw) {
      raw = window.localStorage.getItem(UPDATE_RESUME_STREAM_KEY);
    }
    window.localStorage.removeItem(UPDATE_RESUME_STREAM_KEY);
  } catch {
    // ignore
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeUpdateResumeStream(parsed, nowMs);
  } catch {
    return null;
  }
}

export function clearUpdateResumeStreamStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(UPDATE_RESUME_STREAM_KEY);
    window.localStorage.removeItem(UPDATE_RESUME_STREAM_KEY);
  } catch {
    // ignore
  }
}

export function buildResumeStreamChannel(
  resume: UpdateResumeStream,
  fallbackFactory: (login: string) => StreamChannel
): StreamChannel {
  const base = fallbackFactory(resume.login);
  return {
    ...base,
    login: resume.login,
    displayName: resume.displayName || base.displayName,
    ...(resume.title ? { title: resume.title } : {}),
    ...(resume.category ? { category: resume.category } : {}),
    ...(resume.avatarUrl ? { avatarUrl: resume.avatarUrl } : {}),
    ...(resume.thumbnail ? { thumbnail: resume.thumbnail } : {}),
    ...(resume.viewers !== undefined ? { viewers: resume.viewers } : {}),
    ...(resume.accentColor ? { accentColor: resume.accentColor } : {}),
    isLive: resume.vod ? base.isLive : true,
  };
}
