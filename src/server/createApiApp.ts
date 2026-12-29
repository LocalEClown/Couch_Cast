import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import QRCode from 'qrcode';
import { DEFAULT_BTTV_EMOTES } from '../data/bttvCatalog.ts';
import { buildBttvCdnUrl } from '../utils/bttvParser.ts';
import { logOperationError } from '../utils/errorLogger.ts';
import { createTarArchive } from '../utils/tarBuilder.ts';
import {
  buildPopupCallbackHtml,
  generatePkcePair,
  generateRandomToken,
  parseCookieHeader,
  resolveTwitchRedirectUri,
  TWITCH_OAUTH_SCOPES,
  validateTwitchClientId,
} from '../utils/twitchAuth.ts';
import type {
  AuthSession,
  BttvEmote,
  ChannelVod,
  ChatTopEvent,
  FlatpakManifestFile,
} from '../types/twitch.ts';
import type { TwitchBadgeDef } from '../utils/twitchBadges.ts';
import {
  optimizeTwitchLowLatencyPlaylist,
  stripTwitchAdSlateSegments,
} from '../utils/twitchHlsFilter.ts';
import { resolveStreamUptimeLabel } from '../utils/streamUptime.ts';
import { createUpdateManager, UpdateManagerError } from './updateManager.ts';
import {
  consumeActiveUpdateResumeStream,
  markUpdateHandoffReady,
  writeUpdateResumeStream,
} from './updateHandoff.ts';
import { sanitizeUpdateResumeStream } from '../utils/updateResumeStream.ts';
import {
  clearUserPreferences,
  loadUserPreferences,
  saveUserPreferences,
} from './userPreferencesStore.ts';
import {
  clearBuildSlateAlertsFeed,
  getLiveWatcherHealthStatus,
  installAndEnableLiveWatcher,
  sendTestLiveAlert,
  stopAndDisableLiveWatcher,
  syncPinnedAlertsConfigFile,
} from './liveWatcherManager.ts';
import { FEATURED_SUGGESTED_LOGINS } from '../utils/localAccountStorage.ts';
import {
  computeEmoteFetchCachePolicy,
  countEmotesByProvider,
  type EmoteProviderCounts,
} from '../utils/emoteReload.ts';

const CHANNEL_LOGIN_RE = /^[a-zA-Z0-9_]{2,25}$/;
const TWITCH_PUBLIC_WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const TWITCH_PLAYBACK_TOKEN_HASH =
  '0828119ded1c13477966434e15800ff57ddacf13ba1911c129dc2200705b0712';

interface CachedEntry<T> {
  data: T;
  expiresAt: number;
}

const bttvGlobalCache: { entry: CachedEntry<BttvEmote[]> | null } = { entry: null };
const bttvChannelCache = new Map<string, CachedEntry<BttvEmote[]>>();
const twitchUserCache = new Map<string, CachedEntry<{ id: string; displayName: string }>>();
const liveDirectoryCache: { entry: CachedEntry<unknown[]> | null } = { entry: null };
const globalBadgesCache: { entry: CachedEntry<TwitchBadgeDef[]> | null } = { entry: null };
const channelBadgesCache = new Map<string, CachedEntry<TwitchBadgeDef[]>>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const PARTIAL_CACHE_TTL_MS = 15 * 1000;
const TWITCH_USER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const LIVE_DIR_TTL_MS = 60 * 1000;
const GLOBAL_BADGES_TTL_MS = 60 * 60 * 1000;
const CHANNEL_BADGES_TTL_MS = 15 * 60 * 1000;

export const FLATPAK_FILE_SPECS: Array<{
  filename: string;
  language: FlatpakManifestFile['language'];
  description: string;
  mode: number;
}> = [
  {
    filename: 'org.couchcast.TwitchTV.yml',
    language: 'yaml',
    description:
      'Flatpak builder manifest targeting Freedesktop 24.08 (Node 22 + Electron BaseApp) that builds dist/ and api-server.cjs cleanly.',
    mode: 0o644,
  },
  {
    filename: 'couchcast-launch.sh',
    language: 'bash',
    description:
      'Wayland-first launch wrapper enabling VA-API 1080p60 hardware video decode and fullscreen 10-foot kiosk mode.',
    mode: 0o755,
  },
  {
    filename: 'build-fedora-flatpak.sh',
    language: 'bash',
    description:
      'Turnkey Fedora Workstation / Silverblue / Kinoite build and user-scope Flatpak install script.',
    mode: 0o755,
  },
  {
    filename: 'org.couchcast.TwitchTV.desktop',
    language: 'ini',
    description: 'Freedesktop launcher with KDE Plasma Bigscreen / GNOME TV categories.',
    mode: 0o644,
  },
  {
    filename: 'org.couchcast.TwitchTV.metainfo.xml',
    language: 'xml',
    description: 'AppStream 1.0 software center metadata for GNOME Software and KDE Discover.',
    mode: 0o644,
  },
  {
    filename: 'org.couchcast.TwitchTV.svg',
    language: 'xml',
    description: 'Scalable CouchCast TV icon for GNOME, KDE Discover, and desktop shortcuts.',
    mode: 0o644,
  },
  {
    filename: 'electron-main.mjs',
    language: 'bash',
    description:
      'Sandboxed Electron shell with bundled Express Twitch/BTTV API server and display-sleep inhibition.',
    mode: 0o644,
  },
];

function readConfinedFlatpakFile(flatpakDir: string, filename: string): string | null {
  try {
    const baseDir = path.resolve(flatpakDir);
    const safeName = path.basename(filename);
    const resolved = path.resolve(baseDir, safeName);
    if (!resolved.startsWith(baseDir + path.sep)) {
      logOperationError('flatpak.readFile', new Error('Blocked path outside flatpak directory'), {
        filename,
      });
      return null;
    }
    if (!fs.existsSync(resolved)) {
      return null;
    }
    return fs.readFileSync(resolved, 'utf8');
  } catch (error: unknown) {
    logOperationError('flatpak.readFile', error, { filename });
    return null;
  }
}

function normalizeRemoteBttvEmotes(
  rawList: unknown,
  source: 'bttv-global' | 'bttv-channel',
  channelDisplayName?: string
): BttvEmote[] {
  if (!Array.isArray(rawList)) return [];
  const emotes: BttvEmote[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const code = typeof rec.code === 'string' ? rec.code.trim() : '';
    const imageType =
      rec.imageType === 'gif' || rec.imageType === 'webp' || rec.imageType === 'png'
        ? rec.imageType
        : 'png';
    if (!id || !code || code.length > 48) continue;

    const userObj =
      rec.user && typeof rec.user === 'object' ? (rec.user as Record<string, unknown>) : null;
    const author =
      typeof userObj?.displayName === 'string'
        ? userObj.displayName
        : typeof userObj?.name === 'string'
          ? userObj.name
          : undefined;

    emotes.push({
      id,
      code,
      imageType,
      animated: imageType === 'gif' || Boolean(rec.animated),
      provider: 'bttv',
      source,
      channelName: source === 'bttv-global' ? 'Global' : channelDisplayName,
      author,
      url: buildBttvCdnUrl(id, '2x'),
      previewUrl: buildBttvCdnUrl(id, '3x'),
      fallbackUrls: [buildBttvCdnUrl(id, '1x')],
      fallbackColor: source === 'bttv-global' ? '#7C5CFF' : '#10B981',
      fallbackLabel: code.slice(0, 6),
    });
  }
  return emotes;
}

const SAFE_7TV_FILE_RE = /^[a-zA-Z0-9._-]{3,40}$/;

function pick7tvEmoteUrls(
  safeHostUrl: string,
  hostObj: Record<string, unknown> | null
): { url: string; previewUrl: string; fallbackUrls: string[]; imageType: 'webp' | 'gif' | 'png' } {
  const rawFiles = Array.isArray(hostObj?.files) ? hostObj.files : [];
  const fileNames: string[] = [];
  for (const f of rawFiles) {
    if (f && typeof f === 'object') {
      const name = (f as Record<string, unknown>).name;
      if (typeof name === 'string' && SAFE_7TV_FILE_RE.test(name)) {
        fileNames.push(name);
      }
    }
  }

  const findExact = (candidates: string[]): string | null => {
    for (const c of candidates) {
      if (fileNames.includes(c)) return c;
    }
    return null;
  };

  const primaryFile =
    findExact(['2x.webp', '2x.gif', '2x.png', '2x.avif', '1x.webp', '1x.gif', '1x.png', '1x.avif']) ||
    fileNames[0] ||
    '2x.webp';

  const previewFile =
    findExact(['4x.webp', '3x.webp', '4x.gif', '4x.png', '4x.avif', '3x.gif', '3x.png']) ||
    primaryFile;

  const fallbackOrder = [
    '2x.webp',
    '2x.avif',
    '2x.gif',
    '2x.png',
    '1x.webp',
    '1x.gif',
    '1x.png',
  ];
  const fallbackUrls: string[] = [];
  const availableSet = new Set(fileNames);

  for (const name of fallbackOrder) {
    if (name === primaryFile) continue;
    if (availableSet.size === 0 || availableSet.has(name)) {
      fallbackUrls.push(`${safeHostUrl}/${name}`);
    }
    if (fallbackUrls.length >= 4) break;
  }

  const imageType: 'webp' | 'gif' | 'png' = primaryFile.endsWith('.gif')
    ? 'gif'
    : primaryFile.endsWith('.png')
      ? 'png'
      : 'webp';

  return {
    url: `${safeHostUrl}/${primaryFile}`,
    previewUrl: `${safeHostUrl}/${previewFile}`,
    fallbackUrls,
    imageType,
  };
}

function normalizeRemote7tvEmotes(
  rawList: unknown,
  source: 'bttv-global' | 'bttv-channel',
  channelDisplayName?: string
): BttvEmote[] {
  if (!Array.isArray(rawList)) return [];
  const emotes: BttvEmote[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const code = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!id || !code || code.length > 48) continue;

    const dataObj =
      rec.data && typeof rec.data === 'object' ? (rec.data as Record<string, unknown>) : null;
    const hostObj =
      dataObj?.host && typeof dataObj.host === 'object'
        ? (dataObj.host as Record<string, unknown>)
        : null;
    const rawHostUrl = typeof hostObj?.url === 'string' ? hostObj.url : `//cdn.7tv.app/emote/${id}`;
    const safeHostUrl = rawHostUrl.startsWith('//cdn.7tv.app/')
      ? `https:${rawHostUrl}`
      : rawHostUrl.startsWith('https://cdn.7tv.app/')
        ? rawHostUrl
        : `https://cdn.7tv.app/emote/${id}`;

    const ownerObj =
      dataObj?.owner && typeof dataObj.owner === 'object'
        ? (dataObj.owner as Record<string, unknown>)
        : null;
    const author =
      typeof ownerObj?.display_name === 'string'
        ? ownerObj.display_name
        : typeof ownerObj?.username === 'string'
          ? ownerObj.username
          : undefined;

    const picked = pick7tvEmoteUrls(safeHostUrl, hostObj);
    const animated = Boolean(dataObj?.animated) || picked.imageType === 'gif';
    emotes.push({
      id: `7tv-${id}`,
      code,
      imageType: picked.imageType,
      animated,
      provider: '7tv',
      source,
      channelName: source === 'bttv-global' ? 'Global' : channelDisplayName,
      author,
      url: picked.url,
      previewUrl: picked.previewUrl,
      fallbackUrls: picked.fallbackUrls,
      fallbackColor: '#38BDF8',
      fallbackLabel: code.slice(0, 6),
    });
  }

  return emotes;
}

function normalizeRemoteFfzEmotes(
  rawSets: unknown,
  source: 'bttv-global' | 'bttv-channel',
  channelDisplayName?: string,
  allowedSetIds?: number[]
): BttvEmote[] {
  if (!rawSets || typeof rawSets !== 'object') return [];
  const setsRecord = rawSets as Record<string, unknown>;
  const emotes: BttvEmote[] = [];

  for (const [setKey, setVal] of Object.entries(setsRecord)) {
    if (allowedSetIds && allowedSetIds.length > 0 && !allowedSetIds.includes(Number(setKey))) {
      continue;
    }
    if (!setVal || typeof setVal !== 'object') continue;
    const emoticons = (setVal as Record<string, unknown>).emoticons;
    if (!Array.isArray(emoticons)) continue;

    for (const item of emoticons) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const rawId = rec.id;
      const id =
        typeof rawId === 'number' || typeof rawId === 'string'
          ? String(rawId).replace(/[^0-9]/g, '')
          : '';
      const code = typeof rec.name === 'string' ? rec.name.trim() : '';
      if (!id || !code || code.length > 48) continue;

      const urls =
        rec.urls && typeof rec.urls === 'object' ? (rec.urls as Record<string, unknown>) : {};
      const pickUrl = (val: unknown) =>
        typeof val === 'string' && val.startsWith('https://cdn.frankerfacez.com/')
          ? val
          : typeof val === 'string' && val.startsWith('//cdn.frankerfacez.com/')
            ? `https:${val}`
            : null;

      const url2x =
        pickUrl(urls['2']) || pickUrl(urls['1']) || `https://cdn.frankerfacez.com/emote/${id}/2`;
      const url4x = pickUrl(urls['4']) || url2x;

      const ownerObj =
        rec.owner && typeof rec.owner === 'object' ? (rec.owner as Record<string, unknown>) : null;
      const author =
        typeof ownerObj?.display_name === 'string'
          ? ownerObj.display_name
          : typeof ownerObj?.name === 'string'
            ? ownerObj.name
            : undefined;

      emotes.push({
        id: `ffz-${id}`,
        code,
        imageType: 'png',
        animated: false,
        provider: 'ffz',
        source,
        channelName: source === 'bttv-global' ? 'Global' : channelDisplayName,
        author,
        url: url2x,
        previewUrl: url4x,
        fallbackColor: '#A855F7',
        fallbackLabel: code.slice(0, 6),
      });
    }
  }

  return emotes;
}

interface JsonFetchResult {
  data: unknown;
  ok: boolean;
  status: number | null;
  transportError: boolean;
  hadFailure: boolean;
}

async function fetchJsonWithStatus(
  url: string,
  timeoutMs = 7500,
  retries = 1
): Promise<JsonFetchResult> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'CouchCast-Fedora-Flatpak/1.0' },
      });
      if (!resp.ok) {
        if (resp.status === 404) {
          return { data: null, ok: false, status: 404, transportError: false, hadFailure: false };
        }
        const retryable = resp.status >= 500 || resp.status === 429 || resp.status === 408;
        if (retryable && attempt < retries) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        logOperationError(
          'server.fetchJson',
          new Error(`Upstream HTTP ${resp.status} ${resp.statusText}`),
          { url, status: resp.status }
        );
        return {
          data: null,
          ok: false,
          status: resp.status,
          transportError: retryable,
          hadFailure: true,
        };
      }
      const data = await resp.json();
      return { data, ok: true, status: resp.status, transportError: false, hadFailure: false };
    } catch (error: unknown) {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      logOperationError('server.fetchJson', error, { url, timeoutMs });
      return { data: null, ok: false, status: null, transportError: true, hadFailure: true };
    } finally {
      clearTimeout(timer);
    }
  }
  return { data: null, ok: false, status: null, transportError: true, hadFailure: true };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<unknown> {
  const result = await fetchJsonWithStatus(url, timeoutMs, 0);
  return result.data;
}

async function resolveTwitchUser(
  login: string,
  options?: { forceRefresh?: boolean; oauthSession?: OAuthSessionRecord | null }
): Promise<{ id: string; displayName: string } | null> {
  const cleanLogin = login.toLowerCase();
  const now = Date.now();
  if (!options?.forceRefresh) {
    const cached = twitchUserCache.get(cleanLogin);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const cacheAndReturn = (user: { id: string; displayName: string }) => {
    twitchUserCache.set(cleanLogin, {
      data: user,
      expiresAt: Date.now() + TWITCH_USER_CACHE_TTL_MS,
    });
    return user;
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
        'Content-Type': 'application/json',
        'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
      },
      body: JSON.stringify({
        query: 'query($login: String!) { user(login: $login) { id login displayName } }',
        variables: { login: cleanLogin },
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { user?: { id?: string; displayName?: string } };
      };
      const id = json?.data?.user?.id;
      if (typeof id === 'string' && /^\d+$/.test(id)) {
        return cacheAndReturn({
          id,
          displayName: json.data?.user?.displayName || cleanLogin,
        });
      }
    }
  } catch (error: unknown) {
    logOperationError('twitch.resolveUserGql', error, { login: cleanLogin });
  } finally {
    clearTimeout(timer);
  }

  // Fallback 2: Official Twitch Helix Users API if viewer has a signed-in OAuth session
  if (options?.oauthSession) {
    try {
      const valid = await ensureFreshSessionToken(options.oauthSession);
      if (valid) {
        const helixController = new AbortController();
        const helixTimer = setTimeout(() => helixController.abort(), 4000);
        try {
          const helixRes = await fetch(
            `https://api.twitch.tv/helix/users?login=${encodeURIComponent(cleanLogin)}`,
            {
              signal: helixController.signal,
              headers: {
                Authorization: `Bearer ${options.oauthSession.accessToken}`,
                'Client-Id': options.oauthSession.clientId,
              },
            }
          );
          if (helixRes.ok) {
            const helixPayload = (await helixRes.json()) as {
              data?: Array<{ id?: string; display_name?: string }>;
            };
            const first = helixPayload.data?.[0];
            if (first?.id && /^\d+$/.test(first.id)) {
              return cacheAndReturn({
                id: first.id,
                displayName: first.display_name || cleanLogin,
              });
            }
          }
        } finally {
          clearTimeout(helixTimer);
        }
      }
    } catch (error: unknown) {
      logOperationError('twitch.resolveUserHelix', error, { login: cleanLogin });
    }
  }

  // Fallback 3: IVR user lookup
  const ivrResp = await fetchJsonWithTimeout(
    `https://api.ivr.fi/v2/twitch/user?login=${encodeURIComponent(cleanLogin)}`,
    4000
  );
  if (Array.isArray(ivrResp) && ivrResp[0] && typeof ivrResp[0] === 'object') {
    const rec = ivrResp[0] as Record<string, unknown>;
    if (typeof rec.id === 'string' && /^\d+$/.test(rec.id)) {
      return cacheAndReturn({
        id: rec.id,
        displayName: typeof rec.displayName === 'string' ? rec.displayName : cleanLogin,
      });
    }
  }

  // Fallback 4: DecAPI plain-text numeric Twitch user ID
  const decController = new AbortController();
  const decTimer = setTimeout(() => decController.abort(), 4000);
  try {
    const decRes = await fetch(`https://decapi.me/twitch/id/${encodeURIComponent(cleanLogin)}`, {
      signal: decController.signal,
      headers: { 'User-Agent': 'CouchCast-Fedora-Flatpak/1.0' },
    });
    if (decRes.ok) {
      const text = (await decRes.text()).trim();
      if (/^\d{3,16}$/.test(text)) {
        return cacheAndReturn({ id: text, displayName: cleanLogin });
      }
    }
  } catch (error: unknown) {
    logOperationError('twitch.resolveUserDecApi', error, { login: cleanLogin });
  } finally {
    clearTimeout(decTimer);
  }

  return null;
}

async function getGlobalBttvEmotes(options?: {
  forceRefresh?: boolean;
}): Promise<{
  emotes: BttvEmote[];
  live: boolean;
  partial: boolean;
  providers: EmoteProviderCounts;
}> {
  const now = Date.now();
  const cached = bttvGlobalCache.entry;
  if (!options?.forceRefresh && cached && cached.expiresAt > now) {
    return {
      emotes: cached.data,
      live: true,
      partial: false,
      providers: countEmotesByProvider(cached.data),
    };
  }

  const [bttvRes, stvRes, ffzRes] = await Promise.all([
    fetchJsonWithStatus('https://api.betterttv.net/3/cached/emotes/global', 7500, 1),
    fetchJsonWithStatus('https://7tv.io/v3/emote-sets/global', 7500, 1),
    fetchJsonWithStatus('https://api.frankerfacez.com/v1/set/global', 7500, 1),
  ]);

  const bttvParsed = normalizeRemoteBttvEmotes(bttvRes.data, 'bttv-global', 'Global');
  const stvParsed = normalizeRemote7tvEmotes(
    stvRes.data && typeof stvRes.data === 'object'
      ? (stvRes.data as Record<string, unknown>).emotes
      : null,
    'bttv-global',
    'Global'
  );
  const ffzObj =
    ffzRes.data && typeof ffzRes.data === 'object'
      ? (ffzRes.data as Record<string, unknown>)
      : null;
  const ffzDefaultSets = Array.isArray(ffzObj?.default_sets)
    ? ffzObj.default_sets.filter((n): n is number => typeof n === 'number')
    : undefined;
  const ffzParsed = normalizeRemoteFfzEmotes(
    ffzObj?.sets,
    'bttv-global',
    'Global',
    ffzDefaultSets
  );

  const liveTotal = bttvParsed.length + stvParsed.length + ffzParsed.length;
  const hadTransportError = bttvRes.transportError || stvRes.transportError || ffzRes.transportError;
  const hadHttpFailure = bttvRes.hadFailure || stvRes.hadFailure || ffzRes.hadFailure;

  const policy = computeEmoteFetchCachePolicy({
    emoteCount: liveTotal,
    hadTransportError,
    hadHttpFailure,
    isGlobal: true,
  });

  if (liveTotal > 0) {
    const mergedMap = new Map<string, BttvEmote>();
    for (const fallback of DEFAULT_BTTV_EMOTES) {
      mergedMap.set(fallback.code, fallback);
    }
    for (const e of ffzParsed) mergedMap.set(e.code, e);
    for (const e of bttvParsed) mergedMap.set(e.code, e);
    for (const e of stvParsed) mergedMap.set(e.code, e);

    const merged = Array.from(mergedMap.values());
    if (policy.shouldCache) {
      bttvGlobalCache.entry = { data: merged, expiresAt: now + policy.ttlMs };
    }
    return {
      emotes: merged,
      live: policy.live,
      partial: policy.partial,
      providers: countEmotesByProvider(merged),
    };
  }

  if (!options?.forceRefresh && cached && cached.data.length > 0) {
    return {
      emotes: cached.data,
      live: true,
      partial: true,
      providers: countEmotesByProvider(cached.data),
    };
  }

  return {
    emotes: DEFAULT_BTTV_EMOTES,
    live: false,
    partial: true,
    providers: countEmotesByProvider(DEFAULT_BTTV_EMOTES),
  };
}

const SAFE_7TV_SET_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;

async function getChannelBttvEmotes(
  login: string,
  options?: { forceRefresh?: boolean; oauthSession?: OAuthSessionRecord | null }
): Promise<{
  emotes: BttvEmote[];
  live: boolean;
  partial: boolean;
  providers: EmoteProviderCounts;
}> {
  const cleanLogin = login.toLowerCase();
  const now = Date.now();
  const cached = bttvChannelCache.get(cleanLogin);
  if (!options?.forceRefresh && cached && cached.expiresAt > now) {
    return {
      emotes: cached.data,
      live: true,
      partial: false,
      providers: countEmotesByProvider(cached.data),
    };
  }

  const user = await resolveTwitchUser(cleanLogin, options);
  if (!user) {
    if (!options?.forceRefresh && cached && cached.data.length > 0) {
      return {
        emotes: cached.data,
        live: true,
        partial: true,
        providers: countEmotesByProvider(cached.data),
      };
    }
    return {
      emotes: [],
      live: false,
      partial: true,
      providers: { bttv: 0, sevenTv: 0, ffz: 0 },
    };
  }

  const [bttvRes, stvRes, ffzRes] = await Promise.all([
    fetchJsonWithStatus(`https://api.betterttv.net/3/cached/users/twitch/${user.id}`, 7500, 1),
    fetchJsonWithStatus(`https://7tv.io/v3/users/twitch/${user.id}`, 7500, 1),
    fetchJsonWithStatus(`https://api.frankerfacez.com/v1/room/id/${user.id}`, 7500, 1),
  ]);

  const bttvObj =
    bttvRes.data && typeof bttvRes.data === 'object'
      ? (bttvRes.data as Record<string, unknown>)
      : null;
  const bttvChannel = normalizeRemoteBttvEmotes(
    bttvObj?.channelEmotes,
    'bttv-channel',
    user.displayName
  );
  const bttvShared = normalizeRemoteBttvEmotes(
    bttvObj?.sharedEmotes,
    'bttv-channel',
    user.displayName
  );

  const stvObj =
    stvRes.data && typeof stvRes.data === 'object'
      ? (stvRes.data as Record<string, unknown>)
      : null;
  const stvSet =
    stvObj?.emote_set && typeof stvObj.emote_set === 'object'
      ? (stvObj.emote_set as Record<string, unknown>)
      : null;
  let stvEmotesRaw: unknown = stvSet?.emotes;
  let stvFallbackTransportError = false;
  let stvFallbackHttpFailure = false;

  // Some 7TV responses return emote_set_id without embedding the full emote_set.emotes array
  if (!Array.isArray(stvEmotesRaw) && stvObj) {
    const rawSetId =
      typeof stvObj.emote_set_id === 'string'
        ? stvObj.emote_set_id
        : typeof stvSet?.id === 'string'
          ? stvSet.id
          : '';
    if (SAFE_7TV_SET_ID_RE.test(rawSetId)) {
      const setRes = await fetchJsonWithStatus(
        `https://7tv.io/v3/emote-sets/${encodeURIComponent(rawSetId)}`,
        7500,
        1
      );
      stvFallbackTransportError = setRes.transportError;
      stvFallbackHttpFailure = setRes.hadFailure;
      if (setRes.data && typeof setRes.data === 'object') {
        stvEmotesRaw = (setRes.data as Record<string, unknown>).emotes;
      }
    }
  }
  const stvChannel = normalizeRemote7tvEmotes(stvEmotesRaw, 'bttv-channel', user.displayName);

  const ffzObj =
    ffzRes.data && typeof ffzRes.data === 'object'
      ? (ffzRes.data as Record<string, unknown>)
      : null;
  const ffzChannel = normalizeRemoteFfzEmotes(ffzObj?.sets, 'bttv-channel', user.displayName);

  const mergedMap = new Map<string, BttvEmote>();
  for (const e of ffzChannel) mergedMap.set(e.code, e);
  for (const e of bttvShared) mergedMap.set(e.code, e);
  for (const e of bttvChannel) mergedMap.set(e.code, e);
  for (const e of stvChannel) mergedMap.set(e.code, e);

  const combined = Array.from(mergedMap.values());
  const hadTransportError =
    bttvRes.transportError ||
    stvRes.transportError ||
    stvFallbackTransportError ||
    ffzRes.transportError;
  const hadHttpFailure =
    bttvRes.hadFailure ||
    stvRes.hadFailure ||
    stvFallbackHttpFailure ||
    ffzRes.hadFailure;

  const policy = computeEmoteFetchCachePolicy({
    emoteCount: combined.length,
    hadTransportError,
    hadHttpFailure,
    isGlobal: false,
  });

  if (policy.shouldCache) {
    bttvChannelCache.set(cleanLogin, { data: combined, expiresAt: now + policy.ttlMs });
  } else if (!options?.forceRefresh && cached && cached.data.length > 0) {
    return {
      emotes: cached.data,
      live: true,
      partial: true,
      providers: countEmotesByProvider(cached.data),
    };
  }

  return {
    emotes: combined,
    live: policy.live,
    partial: policy.partial,
    providers: countEmotesByProvider(combined),
  };
}

interface TwitchHlsResult {
  status: 'ok' | 'offline' | 'error';
  playlist?: string;
  error?: string;
}

const HLS_PLAYER_TYPES = ['popout', 'thunderdome', 'autoplay', 'embed'] as const;

async function requestTwitchPlaybackToken(
  cleanLogin: string,
  playerType: string,
  signal: AbortSignal
): Promise<{ value: string; signature: string } | null> {
  const gqlRes = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    signal,
    headers: {
      'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
      'Content-Type': 'application/json',
      'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
    },
    body: JSON.stringify({
      operationName: 'PlaybackAccessToken',
      variables: {
        isLive: true,
        login: cleanLogin,
        isVod: false,
        vodID: '',
        playerType,
      },
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: TWITCH_PLAYBACK_TOKEN_HASH,
        },
      },
    }),
  });

  if (!gqlRes.ok) return null;
  const gqlJson = (await gqlRes.json()) as {
    data?: { streamPlaybackAccessToken?: { value?: string; signature?: string } };
  };
  const token = gqlJson?.data?.streamPlaybackAccessToken;
  if (!token?.value || !token?.signature) return null;
  return { value: token.value, signature: token.signature };
}

async function fetchTwitchHlsPlaylist(
  login: string,
  lowLatency = true
): Promise<TwitchHlsResult> {
  const cleanLogin = login.toLowerCase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    let lastError = 'Unable to obtain Twitch playback token.';

    for (const playerType of HLS_PLAYER_TYPES) {
      const token = await requestTwitchPlaybackToken(cleanLogin, playerType, controller.signal);
      if (!token) {
        continue;
      }

      const randomP = Math.floor(100000 + Math.random() * 899999);
      const usherUrl =
        `https://usher.ttvnw.net/api/channel/hls/${encodeURIComponent(cleanLogin)}.m3u8` +
        `?allow_source=true&allow_audio_only=true&fast_bread=${lowLatency ? 'true' : 'false'}&adblock=true&platform=web` +
        `&player_type=${encodeURIComponent(playerType)}&p=${randomP}` +
        `&player_backend=mediaplayer&playlist_include_framerate=true` +
        `&sig=${encodeURIComponent(token.signature)}&token=${encodeURIComponent(token.value)}`;

      const usherRes = await fetch(usherUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'CouchCast-Fedora-Flatpak/1.0' },
      });

      if (usherRes.status === 404) {
        return { status: 'offline', error: `#${cleanLogin} is currently offline on Twitch.` };
      }

      if (!usherRes.ok) {
        lastError = `Twitch HLS server returned HTTP ${usherRes.status}.`;
        continue;
      }

      const rawPlaylist = await usherRes.text();
      if (!rawPlaylist.includes('#EXTM3U')) {
        continue;
      }

      const llSuffix = lowLatency ? '&ll=1' : '&ll=0';
      const playlist = rawPlaylist.replace(
        /https:\/\/[a-z0-9-]+\.playlist\.ttvnw\.net\/[^\s"']+/gi,
        (variantUrl) => `/api/twitch/variant?u=${encodeURIComponent(variantUrl)}${llSuffix}`
      );

      return { status: 'ok', playlist };
    }

    logOperationError('twitch.hls.fetchPlaylist', new Error(lastError), { login: cleanLogin });
    return { status: 'error', error: lastError };
  } catch (error: unknown) {
    logOperationError('twitch.hls.fetchPlaylist', error, { login: cleanLogin });
    return { status: 'error', error: 'Network error fetching live Twitch HLS stream.' };
  } finally {
    clearTimeout(timer);
  }
}

const VOD_ID_RE = /^[0-9]{4,20}$/;

function isAllowedVodCloudfrontUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.port !== '' ||
      !/^[a-z0-9-]+\.cloudfront\.net$/i.test(parsed.hostname)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function fetchTwitchChannelInfoAndVods(login: string): Promise<{
  login: string;
  displayName: string;
  description: string;
  avatarUrl?: string;
  followersCount: number;
  isLive: boolean;
  streamTitle?: string;
  category?: string;
  viewers?: number;
  thumbnail?: string;
  vods: ChannelVod[];
} | null> {
  const cleanLogin = login.toLowerCase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const query = `
      query($login: String!) {
        user(login: $login) {
          id
          login
          displayName
          description
          profileImageURL(width: 150)
          followers { totalCount }
          stream {
            id
            title
            viewersCount
            game { name }
            previewImageURL(width: 1280, height: 720)
          }
          videos(first: 10, type: ARCHIVE, sort: TIME) {
            edges {
              node {
                id
                title
                lengthSeconds
                viewCount
                publishedAt
                previewThumbnailURL(width: 640, height: 360)
                game { name }
              }
            }
          }
        }
      }
    `;

    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
        'Content-Type': 'application/json',
        'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
      },
      body: JSON.stringify({ query, variables: { login: cleanLogin } }),
    });

    if (!res.ok) {
      logOperationError('twitch.channelInfo', new Error(`GQL HTTP ${res.status}`), {
        login: cleanLogin,
      });
      return null;
    }

    const payload = (await res.json()) as {
      data?: {
        user?: {
          id?: string;
          login?: string;
          displayName?: string;
          description?: string;
          profileImageURL?: string;
          followers?: { totalCount?: number } | null;
          stream?: {
            id?: string;
            title?: string;
            viewersCount?: number;
            game?: { name?: string };
            previewImageURL?: string;
          } | null;
          videos?: {
            edges?: Array<{
              node?: {
                id?: string;
                title?: string;
                lengthSeconds?: number;
                viewCount?: number;
                publishedAt?: string;
                previewThumbnailURL?: string;
                game?: { name?: string } | null;
              };
            }>;
          } | null;
        } | null;
      };
    };

    const user = payload?.data?.user;
    if (!user) return null;

    const rawAvatar = user.profileImageURL ?? '';
    const avatarUrl = rawAvatar.startsWith('https://static-cdn.jtvnw.net/')
      ? rawAvatar
      : undefined;
    const rawThumb = user.stream?.previewImageURL ?? '';
    const streamThumb = rawThumb.startsWith('https://static-cdn.jtvnw.net/') ? rawThumb : undefined;

    const edges = user.videos?.edges ?? [];
    const vods: ChannelVod[] = edges
      .map((edge) => {
        const node = edge?.node;
        const id = typeof node?.id === 'string' ? node.id.trim() : '';
        if (!VOD_ID_RE.test(id)) return null;
        const rawVodThumb = node?.previewThumbnailURL ?? '';
        const safeVodThumb = rawVodThumb.startsWith('https://static-cdn.jtvnw.net/')
          ? rawVodThumb
          : '/src/assets/images/stream_esports_arena_1796277875117.jpg';
        return {
          id,
          title: node?.title || `VOD #${id}`,
          lengthSeconds: typeof node?.lengthSeconds === 'number' ? node.lengthSeconds : 0,
          viewCount: typeof node?.viewCount === 'number' ? node.viewCount : 0,
          publishedAt: node?.publishedAt || new Date().toISOString(),
          thumbnailUrl: safeVodThumb,
          gameName: node?.game?.name || 'Past Broadcast',
        };
      })
      .filter((v): v is ChannelVod => v !== null);

    return {
      login: (user.login || cleanLogin).toLowerCase(),
      displayName: user.displayName || cleanLogin,
      description: user.description || '',
      avatarUrl,
      followersCount: typeof user.followers?.totalCount === 'number' ? user.followers.totalCount : 0,
      isLive: Boolean(user.stream?.id),
      streamTitle: user.stream?.title || undefined,
      category: user.stream?.game?.name || undefined,
      viewers: typeof user.stream?.viewersCount === 'number' ? user.stream.viewersCount : undefined,
      thumbnail: streamThumb,
      vods,
    };
  } catch (error: unknown) {
    logOperationError('twitch.channelInfo', error, { login: cleanLogin });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTwitchVodPlaylist(vodId: string): Promise<TwitchHlsResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const gqlRes = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
        'Content-Type': 'application/json',
        'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
      },
      body: JSON.stringify({
        operationName: 'PlaybackAccessToken',
        variables: {
          isLive: false,
          login: '',
          isVod: true,
          vodID: vodId,
          playerType: 'embed',
        },
        extensions: {
          persistedQuery: {
            version: 1,
            sha256Hash: TWITCH_PLAYBACK_TOKEN_HASH,
          },
        },
      }),
    });

    if (!gqlRes.ok) {
      return { status: 'error', error: 'Unable to obtain Twitch VOD playback token.' };
    }

    const gqlJson = (await gqlRes.json()) as {
      data?: { videoPlaybackAccessToken?: { value?: string; signature?: string } };
    };
    const token = gqlJson?.data?.videoPlaybackAccessToken;
    if (!token?.value || !token?.signature) {
      return { status: 'offline', error: 'VOD playback is unavailable (subscriber-only or expired).' };
    }

    const randomP = Math.floor(100000 + Math.random() * 899999);
    const usherUrl =
      `https://usher.ttvnw.net/vod/${encodeURIComponent(vodId)}.m3u8` +
      `?allow_source=true&allow_audio_only=true&p=${randomP}` +
      `&player_backend=mediaplayer&playlist_include_framerate=true` +
      `&sig=${encodeURIComponent(token.signature)}&token=${encodeURIComponent(token.value)}`;

    const usherRes = await fetch(usherUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': 'CouchCast-Fedora-Flatpak/1.0' },
    });

    if (usherRes.status === 404 || usherRes.status === 403) {
      return { status: 'offline', error: 'This VOD is unavailable on Twitch.' };
    }
    if (!usherRes.ok) {
      return { status: 'error', error: `Twitch VOD server returned HTTP ${usherRes.status}.` };
    }

    const rawPlaylist = await usherRes.text();
    if (!rawPlaylist.includes('#EXTM3U')) {
      return { status: 'offline', error: 'Twitch did not return a valid VOD playlist.' };
    }

    const playlist = rawPlaylist.replace(
      /https:\/\/[a-z0-9-]+\.cloudfront\.net\/[^\s"']+/gi,
      (variantUrl) => `/api/twitch/vod-variant?u=${encodeURIComponent(variantUrl)}`
    );

    return { status: 'ok', playlist };
  } catch (error: unknown) {
    logOperationError('twitch.vod.fetchPlaylist', error, { vodId });
    return { status: 'error', error: 'Network error fetching Twitch VOD stream.' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveTwitchDirectory(): Promise<unknown[]> {
  const now = Date.now();
  if (liveDirectoryCache.entry && liveDirectoryCache.entry.expiresAt > now) {
    return liveDirectoryCache.entry.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const [res, featuredStatuses] = await Promise.all([
      fetch('https://gql.twitch.tv/gql', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
          'Content-Type': 'application/json',
          'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
        },
        body: JSON.stringify({
          query:
            'query { streams(first: 9, options: { sort: VIEWER_COUNT }) { edges { node { id title viewersCount createdAt broadcaster { login displayName profileImageURL(width: 70) } game { name } previewImageURL(width: 1280, height: 720) } } } }',
        }),
      }),
      fetchChannelStatusesByLogins([...FEATURED_SUGGESTED_LOGINS]).catch(() => []),
    ]);

    const liveFeatured = (
      Array.isArray(featuredStatuses) ? featuredStatuses : []
    ).filter((item): item is Record<string, unknown> => {
      if (!item || typeof item !== 'object') return false;
      return (item as { isLive?: boolean }).isLive === true;
    });

    if (!res.ok) {
      logOperationError('twitch.liveDirectory', new Error(`GQL HTTP ${res.status}`));
      if (liveFeatured.length > 0) {
        return liveFeatured.map((item, idx) => ({
          ...item,
          isFeatured: idx === 0,
          isLiveDirectory: true,
        }));
      }
      return [];
    }

    const payload = (await res.json()) as {
      data?: {
        streams?: {
          edges?: Array<{
            node?: {
              id?: string;
              title?: string;
              viewersCount?: number;
              createdAt?: string;
              broadcaster?: { login?: string; displayName?: string; profileImageURL?: string };
              game?: { name?: string };
              previewImageURL?: string;
            };
          }>;
        };
      };
    };

    const edges = payload?.data?.streams?.edges ?? [];
    const streams = edges
      .map((edge, idx) => {
        const node = edge?.node;
        const login = node?.broadcaster?.login?.toLowerCase() ?? '';
        if (!CHANNEL_LOGIN_RE.test(login)) return null;
        const rawThumb = node?.previewImageURL ?? '';
        const safeThumb = rawThumb.startsWith('https://static-cdn.jtvnw.net/')
          ? rawThumb
          : '/src/assets/images/stream_esports_arena_1796277875117.jpg';
        const rawAvatar = node?.broadcaster?.profileImageURL ?? '';
        const avatarUrl = rawAvatar.startsWith('https://static-cdn.jtvnw.net/')
          ? rawAvatar
          : undefined;

        return {
          id: node?.id || `live-${login}`,
          login,
          displayName: node?.broadcaster?.displayName || login,
          title: node?.title || `Live Broadcast — twitch.tv/${login}`,
          category: node?.game?.name || 'Live',
          viewers: typeof node?.viewersCount === 'number' ? node.viewersCount : 0,
          resolution: '1080p60',
          fps: 60,
          bitrateKbps: 8000,
          thumbnail: safeThumb,
          ...(avatarUrl ? { avatarUrl } : {}),
          ...(typeof node?.createdAt === 'string' && node.createdAt
            ? { startedAt: node.createdAt }
            : {}),
          uptime: resolveStreamUptimeLabel({ startedAt: node?.createdAt }) || 'LIVE',
          accentColor: '#7C5CFF',
          isFeatured: idx === 0,
          isLive: true,
          isLiveDirectory: true,
          bttvCount: 78,
          sampleChat: [
            {
              user: 'CouchCast',
              color: '#93C5FD',
              text: `Connected to #${login} live stream with BetterTTV emotes PogU`,
            },
          ],
        };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);

    const seenLogins = new Set(streams.map((s) => s.login));
    const mergedStreams = [...streams];
    for (const featured of liveFeatured) {
      const login = typeof featured.login === 'string' ? featured.login.toLowerCase() : '';
      if (!login || seenLogins.has(login)) continue;
      seenLogins.add(login);
      mergedStreams.push({
        ...(featured as (typeof streams)[number]),
        isFeatured: mergedStreams.length === 0,
        isLive: true,
        isLiveDirectory: true,
      });
    }

    liveDirectoryCache.entry = { data: mergedStreams, expiresAt: now + LIVE_DIR_TTL_MS };
    return mergedStreams;
  } catch (error: unknown) {
    logOperationError('twitch.liveDirectory', error);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function normalizeGqlBadges(rawList: unknown): TwitchBadgeDef[] {
  if (!Array.isArray(rawList)) return [];
  const badges: TwitchBadgeDef[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const setId = typeof rec.setID === 'string' ? rec.setID.trim() : '';
    const version = typeof rec.version === 'string' ? rec.version.trim() : '';
    const title = typeof rec.title === 'string' ? rec.title.trim() : setId;
    const imageUrl = typeof rec.imageURL === 'string' ? rec.imageURL.trim() : '';
    if (
      !setId ||
      !version ||
      !imageUrl.startsWith('https://static-cdn.jtvnw.net/badges/')
    ) {
      continue;
    }
    badges.push({ setId, version, title: title || setId, imageUrl });
  }
  return badges;
}

async function fetchTwitchChannelBadges(
  login: string
): Promise<{ global: TwitchBadgeDef[]; channelBadges: TwitchBadgeDef[] }> {
  const cleanLogin = login.toLowerCase();
  const now = Date.now();
  const cachedGlobal =
    globalBadgesCache.entry && globalBadgesCache.entry.expiresAt > now
      ? globalBadgesCache.entry.data
      : null;
  const cachedChannel = channelBadgesCache.get(cleanLogin);
  const validChannel = cachedChannel && cachedChannel.expiresAt > now ? cachedChannel.data : null;

  if (cachedGlobal && validChannel) {
    return { global: cachedGlobal, channelBadges: validChannel };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const query = cachedGlobal
      ? 'query($login: String!) { user(login: $login) { id broadcastBadges { setID version title imageURL(size: DOUBLE) } } }'
      : 'query($login: String!) { globalBadges: badges { setID version title imageURL(size: DOUBLE) } user(login: $login) { id broadcastBadges { setID version title imageURL(size: DOUBLE) } } }';

    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
        'Content-Type': 'application/json',
        'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
      },
      body: JSON.stringify({ query, variables: { login: cleanLogin } }),
    });

    if (!res.ok) {
      logOperationError('twitch.badges', new Error(`GQL HTTP ${res.status}`), { login: cleanLogin });
      return {
        global: globalBadgesCache.entry?.data ?? [],
        channelBadges: cachedChannel?.data ?? [],
      };
    }

    const payload = (await res.json()) as {
      data?: {
        globalBadges?: unknown;
        user?: { broadcastBadges?: unknown } | null;
      };
    };

    let global = cachedGlobal ?? [];
    if (!cachedGlobal) {
      const parsedGlobal = normalizeGqlBadges(payload?.data?.globalBadges);
      if (parsedGlobal.length > 0) {
        global = parsedGlobal;
        globalBadgesCache.entry = { data: parsedGlobal, expiresAt: now + GLOBAL_BADGES_TTL_MS };
      }
    }

    const channelBadges = normalizeGqlBadges(payload?.data?.user?.broadcastBadges);
    channelBadgesCache.set(cleanLogin, {
      data: channelBadges,
      expiresAt: now + CHANNEL_BADGES_TTL_MS,
    });

    return { global, channelBadges };
  } catch (error: unknown) {
    logOperationError('twitch.badges', error, { login: cleanLogin });
    return {
      global: globalBadgesCache.entry?.data ?? [],
      channelBadges: cachedChannel?.data ?? [],
    };
  } finally {
    clearTimeout(timer);
  }
}

interface OAuthSessionRecord {
  sessionId: string;
  clientId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
  userId: string;
  login: string;
  displayName: string;
  avatarUrl: string | null;
}

interface PendingDeviceFlow {
  flowId: string;
  deviceCode: string;
  clientId: string;
  expiresAt: number;
  intervalSec: number;
}

interface PendingPkceFlow {
  state: string;
  codeVerifier: string;
  clientId: string;
  redirectUri: string;
  expiresAt: number;
}

const SESSION_COOKIE_NAME = 'couchcast_sid';
const SESSION_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const oauthSessions = new Map<string, OAuthSessionRecord>();
const pendingDeviceFlows = new Map<string, PendingDeviceFlow>();
const pendingPkceFlows = new Map<string, PendingPkceFlow>();
const refreshInFlight = new Map<string, Promise<boolean>>();

function getAuthSessionsFilePath(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'couchcast', 'auth-sessions.json');
}

function isSessionRetainable(session: OAuthSessionRecord | null | undefined, now: number): boolean {
  if (!session || typeof session.sessionId !== 'string' || !session.sessionId) return false;
  if (typeof session.accessToken !== 'string' || !session.accessToken) return false;
  // Retain session across PC restarts whenever access token is still valid OR we have a refresh token
  return session.expiresAt > now || Boolean(session.refreshToken);
}

function loadPersistedSessions(): void {
  try {
    const file = getAuthSessionsFilePath();
    if (!fs.existsSync(file)) return;
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return;
    const now = Date.now();
    for (const item of data) {
      if (isSessionRetainable(item as OAuthSessionRecord, now)) {
        oauthSessions.set(item.sessionId, item as OAuthSessionRecord);
      }
    }
  } catch (err: unknown) {
    logOperationError('auth.loadPersistedSessions', err);
  }
}

function persistSessions(): void {
  try {
    const file = getAuthSessionsFilePath();
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const now = Date.now();
    const active = Array.from(oauthSessions.values()).filter((s) => isSessionRetainable(s, now));
    const tmpFile = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(active, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpFile, file);
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      // ignore chmod failures on filesystems that don't support POSIX modes
    }
  } catch (err: unknown) {
    logOperationError('auth.persistSessions', err);
  }
}

function getConfiguredServerClientId(): string {
  const raw = (process.env.TWITCH_CLIENT_ID || '').trim();
  const check = validateTwitchClientId(raw);
  return check.valid ? check.clientId : '';
}

function resolveEffectiveClientId(): {
  valid: boolean;
  clientId: string;
  error?: string;
} {
  const serverId = getConfiguredServerClientId();
  if (serverId) return { valid: true, clientId: serverId };
  return {
    valid: false,
    clientId: '',
    error:
      'TWITCH_CLIENT_ID is not configured in server secrets. Add it in AI Studio Secrets and restart the server.',
  };
}

function purgeExpiredAuthState() {
  const now = Date.now();
  let changed = false;
  for (const [id, flow] of pendingDeviceFlows) {
    if (flow.expiresAt <= now) pendingDeviceFlows.delete(id);
  }
  for (const [state, flow] of pendingPkceFlows) {
    if (flow.expiresAt <= now) pendingPkceFlows.delete(state);
  }
  for (const [sid, session] of oauthSessions) {
    if (!isSessionRetainable(session, now)) {
      oauthSessions.delete(sid);
      changed = true;
    }
  }
  if (changed) {
    persistSessions();
  }
}

function isLoopbackRequest(req: express.Request): boolean {
  const remote = String(req.socket?.remoteAddress || req.ip || '').trim();
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}

function getSessionFromRequest(
  req: express.Request,
  options?: { allowDesktopFallback?: boolean; runtimeMode?: 'electron' | 'web' }
): OAuthSessionRecord | null {
  try {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const hit = oauthSessions.get(token);
      if (hit) return hit;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const sid = cookies[SESSION_COOKIE_NAME];
    if (sid) {
      const hit = oauthSessions.get(sid);
      if (hit) return hit;
    }
    // Single-user local Electron desktop app: if cookies were cleared/dropped across a PC restart,
    // restore the user's locally persisted OAuth session on loopback only. Explicit logout deletes it.
    if (
      options?.allowDesktopFallback &&
      options?.runtimeMode === 'electron' &&
      isLoopbackRequest(req) &&
      oauthSessions.size > 0
    ) {
      let best: OAuthSessionRecord | null = null;
      for (const candidate of oauthSessions.values()) {
        if (!best || candidate.expiresAt > best.expiresAt) {
          best = candidate;
        }
      }
      if (best) return best;
    }
  } catch (error: unknown) {
    logOperationError('auth.getSession', error);
  }
  return null;
}

function setSessionCookie(req: express.Request, res: express.Response, sessionId: string) {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    String(process.env.APP_URL || '').startsWith('https://');
  const attrs = isHttps
    ? `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${SESSION_COOKIE_MAX_AGE_SEC}`
    : `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_COOKIE_MAX_AGE_SEC}`;
  res.setHeader('Set-Cookie', attrs);
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    String(process.env.APP_URL || '').startsWith('https://');
  const attrs = isHttps
    ? `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
    : `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  res.setHeader('Set-Cookie', attrs);
}

function toPublicAuthSession(rec: OAuthSessionRecord | null): AuthSession {
  if (!rec) {
    return {
      mode: 'anonymous',
      login: null,
      displayName: null,
      userId: null,
      avatarUrl: null,
      scopes: [],
      canSendIrc: false,
    };
  }
  return {
    mode: 'oauth',
    login: rec.login,
    displayName: rec.displayName,
    userId: rec.userId,
    avatarUrl: rec.avatarUrl,
    scopes: rec.scopes,
    canSendIrc: rec.scopes.includes('chat:edit'),
  };
}

async function fetchTwitchUserProfile(
  accessToken: string,
  clientId: string
): Promise<{ userId: string; login: string; displayName: string; avatarUrl: string | null } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://api.twitch.tv/helix/users', {
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Client-Id': clientId,
      },
    });
    if (!res.ok) {
      logOperationError('auth.helixUsers', new Error(`Helix users HTTP ${res.status}`));
      return null;
    }
    const payload = (await res.json()) as {
      data?: Array<{
        id?: string;
        login?: string;
        display_name?: string;
        profile_image_url?: string;
      }>;
    };
    const user = payload.data?.[0];
    if (!user?.id || !user?.login) return null;
    return {
      userId: user.id,
      login: user.login.toLowerCase(),
      displayName: user.display_name || user.login,
      avatarUrl:
        typeof user.profile_image_url === 'string' &&
        user.profile_image_url.startsWith('https://static-cdn.jtvnw.net/')
          ? user.profile_image_url
          : null,
    };
  } catch (error: unknown) {
    logOperationError('auth.helixUsers', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureFreshSessionToken(session: OAuthSessionRecord): Promise<boolean> {
  if (session.expiresAt - Date.now() > 5 * 60 * 1000) return true;
  if (!session.refreshToken) {
    return session.expiresAt > Date.now();
  }

  const existing = refreshInFlight.get(session.sessionId);
  if (existing) {
    return existing;
  }

  const runRefresh = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken || '',
        client_id: session.clientId,
      });
      const res = await fetch('https://id.twitch.tv/oauth2/token', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) {
          // Twitch explicitly revoked or invalidated the refresh token
          oauthSessions.delete(session.sessionId);
          persistSessions();
        }
        return false;
      }
      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string[];
      };
      if (!data.access_token) return false;
      session.accessToken = data.access_token;
      if (data.refresh_token) session.refreshToken = data.refresh_token;
      session.expiresAt = Date.now() + Math.max(300, Number(data.expires_in) || 14400) * 1000;
      if (Array.isArray(data.scope)) session.scopes = data.scope;
      persistSessions();
      return true;
    } catch (error: unknown) {
      // Transient network failure (e.g. PC just booted before Wi-Fi settled): keep persisted session for next retry
      logOperationError('auth.refreshToken', error);
      return session.expiresAt > Date.now();
    } finally {
      clearTimeout(timer);
      refreshInFlight.delete(session.sessionId);
    }
  })();

  refreshInFlight.set(session.sessionId, runRefresh);
  return runRefresh;
}

async function fetchChannelActiveEvents(login: string): Promise<{
  poll: ChatTopEvent | null;
  prediction: ChatTopEvent | null;
  hypeTrain: ChatTopEvent | null;
  pinnedMessage: ChatTopEvent | null;
}> {
  const cleanLogin = login.toLowerCase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  let poll: ChatTopEvent | null = null;
  let prediction: ChatTopEvent | null = null;
  let hypeTrain: ChatTopEvent | null = null;
  let pinnedMessage: ChatTopEvent | null = null;

  const fetchPoll = async () => {
    try {
      // Public GQL poll lookup (fails gracefully if schema changes or no active poll)
      const gqlRes = await fetch('https://gql.twitch.tv/gql', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
          'Content-Type': 'application/json',
          'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
        },
        body: JSON.stringify({
          query: `query($login: String!) {
            channel(name: $login) {
              id
              poll {
                id
                title
                status
                totalVoters
                remainingDurationMilliseconds
                choices {
                  id
                  title
                  votes { total }
                }
              }
            }
          }`,
          variables: { login: cleanLogin },
        }),
      });

      if (!gqlRes.ok) return;
      const json = (await gqlRes.json()) as {
        data?: {
          channel?: {
            poll?: {
              id?: string;
              title?: string;
              status?: string;
              totalVoters?: number;
              remainingDurationMilliseconds?: number;
              choices?: Array<{
                id?: string;
                title?: string;
                votes?: { total?: number };
              }>;
            } | null;
          } | null;
        };
      };

      const rawPoll = json?.data?.channel?.poll;
      if (rawPoll && rawPoll.status === 'ACTIVE' && typeof rawPoll.title === 'string') {
        const choices = Array.isArray(rawPoll.choices)
          ? rawPoll.choices
              .filter((c) => c && typeof c.title === 'string')
              .slice(0, 5)
              .map((c, idx) => ({
                id: typeof c.id === 'string' ? c.id : `choice-${idx}`,
                title: String(c.title).trim(),
                votes: typeof c.votes?.total === 'number' ? c.votes.total : 0,
              }))
          : [];
        const remMs =
          typeof rawPoll.remainingDurationMilliseconds === 'number'
            ? rawPoll.remainingDurationMilliseconds
            : 0;
        const remSec = Math.max(0, Math.round(remMs / 1000));
        const totalVotes =
          typeof rawPoll.totalVoters === 'number'
            ? rawPoll.totalVoters
            : choices.reduce((acc, item) => acc + item.votes, 0);

        poll = {
          id: `poll-${rawPoll.id || cleanLogin}`,
          kind: 'poll',
          title: rawPoll.title.trim(),
          subtitle:
            remSec > 0
              ? `${totalVotes.toLocaleString()} votes · ${Math.floor(remSec / 60)}:${String(remSec % 60).padStart(2, '0')} left`
              : `${totalVotes.toLocaleString()} votes`,
          badgeText: 'POLL',
          accentColor: '#38BDF8',
          eventStatus: rawPoll.status,
          pollChoices: choices,
          createdAt: Date.now(),
          source: 'channel-api',
        };
      }
    } catch {
      // Non-fatal
    }
  };

  const fetchPrediction = async () => {
    try {
      const gqlRes = await fetch('https://gql.twitch.tv/gql', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
          'Content-Type': 'application/json',
          'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
        },
        body: JSON.stringify({
          query: `query($login: String!) {
            channel(name: $login) {
              id
              activePredictionEvents {
                id
                title
                status
                predictionWindowSeconds
                createdAt
                outcomes {
                  id
                  title
                  color
                  totalUsers
                  totalPoints
                }
              }
            }
          }`,
          variables: { login: cleanLogin },
        }),
      });

      if (!gqlRes.ok) return;
      const json = (await gqlRes.json()) as {
        data?: {
          channel?: {
            activePredictionEvents?: Array<{
              id?: string;
              title?: string;
              status?: string;
              predictionWindowSeconds?: number;
              createdAt?: string;
              outcomes?: Array<{
                id?: string;
                title?: string;
                color?: string;
                totalUsers?: number;
                totalPoints?: number;
              }>;
            }> | null;
          } | null;
        };
      };

      const events = json?.data?.channel?.activePredictionEvents;
      const rawPred = Array.isArray(events)
        ? events.find(
            (e) => e && (e.status === 'ACTIVE' || e.status === 'LOCKED') && typeof e.title === 'string'
          ) ?? events[0]
        : null;

      if (
        rawPred &&
        typeof rawPred.title === 'string' &&
        (rawPred.status === 'ACTIVE' || rawPred.status === 'LOCKED')
      ) {
        const outcomes = Array.isArray(rawPred.outcomes)
          ? rawPred.outcomes
              .filter((o) => o && typeof o.title === 'string')
              .slice(0, 6)
              .map((o, idx) => {
                const points = typeof o.totalPoints === 'number' ? o.totalPoints : 0;
                const users = typeof o.totalUsers === 'number' ? o.totalUsers : 0;
                const colorNorm: 'BLUE' | 'PINK' | undefined =
                  o.color === 'PINK' ? 'PINK' : o.color === 'BLUE' ? 'BLUE' : undefined;
                return {
                  id: typeof o.id === 'string' ? o.id : `outcome-${idx}`,
                  title: String(o.title).trim(),
                  votes: points > 0 ? points : users,
                  points,
                  color: colorNorm,
                };
              })
          : [];
        const totalPoints = outcomes.reduce((acc, item) => acc + (item.points ?? 0), 0);
        const totalUsers = Array.isArray(rawPred.outcomes)
          ? rawPred.outcomes.reduce((acc, o) => acc + (typeof o.totalUsers === 'number' ? o.totalUsers : 0), 0)
          : 0;

        prediction = {
          id: `pred-${rawPred.id || cleanLogin}`,
          kind: 'prediction',
          title: rawPred.title.trim(),
          subtitle:
            rawPred.status === 'LOCKED'
              ? `Locked · ${totalPoints.toLocaleString()} pts`
              : totalUsers > 0
                ? `${totalPoints.toLocaleString()} pts · ${totalUsers.toLocaleString()} bettors`
                : `${totalPoints.toLocaleString()} pts pool`,
          badgeText: rawPred.status === 'LOCKED' ? 'BET LOCKED' : 'PREDICTION',
          accentColor: '#F59E0B',
          eventStatus: rawPred.status,
          totalPoolPoints: totalPoints,
          pollChoices: outcomes,
          createdAt: Date.now(),
          source: 'channel-api',
        };
      }
    } catch {
      // Non-fatal
    }
  };

  try {
    await Promise.allSettled([fetchPoll(), fetchPrediction()]);
  } catch {
    // Non-fatal: active events are best-effort enhancements alongside live IRC USERNOTICE events
  } finally {
    clearTimeout(timer);
  }

  return { poll, prediction, hypeTrain, pinnedMessage };
}

const broadcasterIdCache = new Map<string, { id: string; expiresAt: number }>();

async function resolveTwitchBroadcasterId(login: string): Promise<string | null> {
  const cleanLogin = String(login || '').trim().toLowerCase();
  if (!CHANNEL_LOGIN_RE.test(cleanLogin)) return null;

  const cached = broadcasterIdCache.get(cleanLogin);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.id;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
        'Content-Type': 'application/json',
        'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
      },
      body: JSON.stringify({
        query: `query($login: String!) { user(login: $login) { id } }`,
        variables: { login: cleanLogin },
      }),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { data?: { user?: { id?: string } | null } };
    const id = typeof payload.data?.user?.id === 'string' ? payload.data.user.id.trim() : '';
    if (!/^\d+$/.test(id)) return null;
    broadcasterIdCache.set(cleanLogin, { id, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
    return id;
  } catch (error: unknown) {
    logOperationError('twitch.resolveBroadcasterId', error, { login: cleanLogin });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchChannelStatusesByLogins(logins: string[]): Promise<unknown[]> {
  const cleanLogins = Array.from(
    new Set(
      logins
        .map((item) => String(item || '').trim().toLowerCase())
        .filter((item) => CHANNEL_LOGIN_RE.test(item))
    )
  ).slice(0, 30);

  if (cleanLogins.length === 0) return [];

  const fields = cleanLogins
    .map(
      (login, idx) =>
        `u${idx}: user(login: "${login}") { id login displayName profileImageURL(width: 70) stream { id title viewersCount createdAt game { name } previewImageURL(width: 1280, height: 720) } }`
    )
    .join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);

  try {
    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Client-ID': TWITCH_PUBLIC_WEB_CLIENT_ID,
        'Content-Type': 'application/json',
        'User-Agent': 'CouchCast-Fedora-Flatpak/1.0',
      },
      body: JSON.stringify({ query: `query {\n${fields}\n}` }),
    });

    if (!res.ok) {
      logOperationError('twitch.channelStatuses', new Error(`GQL HTTP ${res.status}`));
      return [];
    }

    const payload = (await res.json()) as {
      data?: Record<
        string,
        {
          id?: string;
          login?: string;
          displayName?: string;
          profileImageURL?: string;
          stream?: {
            id?: string;
            title?: string;
            viewersCount?: number;
            createdAt?: string;
            game?: { name?: string };
            previewImageURL?: string;
          } | null;
        } | null
      >;
    };

    const data = payload.data ?? {};
    return cleanLogins.map((login, idx) => {
      const user = data[`u${idx}`];
      const stream = user?.stream ?? null;
      const isLive = Boolean(stream?.id);
      const rawThumb = stream?.previewImageURL ?? '';
      const safeThumb = rawThumb.startsWith('https://static-cdn.jtvnw.net/')
        ? rawThumb
        : '/src/assets/images/stream_esports_arena_1796277875117.jpg';
      const rawAvatar = user?.profileImageURL ?? '';
      const avatarUrl = rawAvatar.startsWith('https://static-cdn.jtvnw.net/')
        ? rawAvatar
        : undefined;

      return {
        id: stream?.id || `ch-${login}`,
        login,
        displayName: user?.displayName || login,
        title: isLive
          ? stream?.title || `Live Broadcast — twitch.tv/${login}`
          : `Offline · twitch.tv/${login}`,
        category: stream?.game?.name || (isLive ? 'Live' : 'Offline'),
        viewers: typeof stream?.viewersCount === 'number' ? stream.viewersCount : 0,
        resolution: '1080p60',
        fps: 60,
        bitrateKbps: 8000,
        thumbnail: safeThumb,
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(isLive && typeof stream?.createdAt === 'string' && stream.createdAt
          ? { startedAt: stream.createdAt }
          : {}),
        uptime: isLive ? resolveStreamUptimeLabel({ startedAt: stream?.createdAt }) || 'LIVE' : 'OFFLINE',
        accentColor: '#7C5CFF',
        isLive,
        bttvCount: 78,
        sampleChat: [
          {
            user: 'CouchCast',
            color: '#93C5FD',
            text: `Joined #${login} live chat`,
          },
        ],
      };
    });
  } catch (error: unknown) {
    logOperationError('twitch.channelStatuses', error, { count: cleanLogins.length });
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHelixFollowedStreams(session: OAuthSessionRecord): Promise<unknown[]> {
  const valid = await ensureFreshSessionToken(session);
  if (!valid) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const url = new URL('https://api.twitch.tv/helix/streams/followed');
    url.searchParams.set('user_id', session.userId);
    url.searchParams.set('first', '100');

    const res = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'Client-Id': session.clientId,
      },
    });
    if (!res.ok) {
      logOperationError('twitch.helixFollowed', new Error(`Helix followed HTTP ${res.status}`));
      return [];
    }

    const payload = (await res.json()) as {
      data?: Array<{
        id?: string;
        user_login?: string;
        user_name?: string;
        title?: string;
        game_name?: string;
        viewer_count?: number;
        started_at?: string;
        thumbnail_url?: string;
      }>;
    };

    const rawItems = (payload.data ?? []).filter((item) =>
      CHANNEL_LOGIN_RE.test((item.user_login || '').toLowerCase())
    );

    const avatarMap = new Map<string, string>();
    if (rawItems.length > 0) {
      try {
        const usersUrl = new URL('https://api.twitch.tv/helix/users');
        for (const item of rawItems.slice(0, 100)) {
          if (item.user_login) {
            usersUrl.searchParams.append('login', item.user_login.toLowerCase());
          }
        }
        const usersRes = await fetch(usersUrl.toString(), {
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            'Client-Id': session.clientId,
          },
        });
        if (usersRes.ok) {
          const usersJson = (await usersRes.json()) as {
            data?: Array<{ login?: string; profile_image_url?: string }>;
          };
          for (const u of usersJson.data ?? []) {
            if (
              u.login &&
              typeof u.profile_image_url === 'string' &&
              u.profile_image_url.startsWith('https://static-cdn.jtvnw.net/')
            ) {
              avatarMap.set(u.login.toLowerCase(), u.profile_image_url);
            }
          }
        }
      } catch {
        // ignore secondary avatar lookup failures
      }
    }

    return rawItems.map((item) => {
      const login = (item.user_login || '').toLowerCase();
      const thumbUrl = (item.thumbnail_url || '')
        .replace('{width}', '1280')
        .replace('{height}', '720');
      const safeThumb = thumbUrl.startsWith('https://static-cdn.jtvnw.net/')
        ? thumbUrl
        : '/src/assets/images/stream_esports_arena_1796277875117.jpg';
      const avatarUrl = avatarMap.get(login);
      return {
        id: item.id || `followed-${login}`,
        login,
        displayName: item.user_name || login,
        title: item.title || `Live Broadcast — twitch.tv/${login}`,
        category: item.game_name || 'Live',
        viewers: typeof item.viewer_count === 'number' ? item.viewer_count : 0,
        resolution: '1080p60',
        fps: 60,
        bitrateKbps: 8000,
        thumbnail: safeThumb,
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(typeof item.started_at === 'string' && item.started_at
          ? { startedAt: item.started_at }
          : {}),
        uptime: resolveStreamUptimeLabel({ startedAt: item.started_at }) || 'LIVE',
        accentColor: '#7C5CFF',
        isLive: true,
        isAccountFollow: true,
        bttvCount: 78,
        sampleChat: [
          {
            user: 'CouchCast',
            color: '#93C5FD',
            text: `Joined #${login} live chat`,
          },
        ],
      };
    });
  } catch (error: unknown) {
    logOperationError('twitch.helixFollowed', error);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHelixFollowedLogins(session: OAuthSessionRecord): Promise<string[]> {
  const valid = await ensureFreshSessionToken(session);
  if (!valid) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const url = new URL('https://api.twitch.tv/helix/channels/followed');
    url.searchParams.set('user_id', session.userId);
    url.searchParams.set('first', '100');

    const res = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'Client-Id': session.clientId,
      },
    });
    if (!res.ok) {
      return [];
    }

    const payload = (await res.json()) as {
      data?: Array<{ broadcaster_login?: string }>;
    };

    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of payload.data ?? []) {
      const login = (item.broadcaster_login || '').trim().toLowerCase();
      if (CHANNEL_LOGIN_RE.test(login) && !seen.has(login)) {
        seen.add(login);
        out.push(login);
      }
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export interface CreateApiAppOptions {
  flatpakDir: string;
  linuxAppImagePath?: string;
  runtimeMode?: 'electron' | 'web';
  currentVersion?: string;
  nativeVersion?: string;
  activeOverrideVersion?: string | null;
  builtinRepo?: string;
  supportsHotSwap?: boolean;
  onRequestRelaunch?: () => void;
  onRequestQuit?: () => void;
  onBeforeProcessExitRelaunch?: () => Promise<void> | void;
  onHandoffAck?: () => void;
}

const execFileAsync = promisify(execFile);
const configuredAppImageBuilds = new Map<string, Promise<string>>();

function resolveFallbackRequestOrigin(req: express.Request): string | undefined {
  if (typeof req.headers.origin === 'string' && req.headers.origin.trim()) {
    return req.headers.origin.trim();
  }
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : req.protocol;
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
  if (
    (forwardedProto === 'http' || forwardedProto === 'https') &&
    hostHeader &&
    !hostHeader.includes('/') &&
    !hostHeader.includes('@')
  ) {
    return `${forwardedProto}://${hostHeader}`;
  }
  return undefined;
}

export function createApiApp(options: CreateApiAppOptions): express.Express {
  const {
    flatpakDir,
    linuxAppImagePath,
    runtimeMode = 'web',
    currentVersion,
    nativeVersion,
    activeOverrideVersion,
    builtinRepo,
    supportsHotSwap,
    onRequestRelaunch,
    onRequestQuit,
    onBeforeProcessExitRelaunch,
    onHandoffAck,
  } = options;
  loadPersistedSessions();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const updateManager = createUpdateManager({
    runtimeMode,
    currentVersion,
    nativeVersion,
    activeOverrideVersion,
    builtinRepo,
    supportsHotSwap,
    onRequestRelaunch,
    onBeforeProcessExitRelaunch,
  });

  const resolveConfiguredAppImagePath = async (): Promise<string> => {
    const fallbackPath = linuxAppImagePath ? path.resolve(linuxAppImagePath) : '';
    const clientId = getConfiguredServerClientId();
    if (!linuxAppImagePath || !clientId) {
      return fallbackPath;
    }

    const repoRoot = path.dirname(path.resolve(linuxAppImagePath));
    const buildScriptPath = path.join(repoRoot, 'scripts', 'build-appimage.mjs');
    const electronBinPath = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron');
    const appImageToolPath = path.join(
      repoRoot,
      'build',
      'tools',
      'appimagetool-root',
      'AppRun'
    );

    if (
      !fs.existsSync(buildScriptPath) ||
      !fs.existsSync(electronBinPath) ||
      !fs.existsSync(appImageToolPath)
    ) {
      return fallbackPath;
    }

    const distIndexPath = path.join(repoRoot, 'dist', 'index.html');
    const electronServerPath = path.join(repoRoot, 'src', 'server', 'electronServer.ts');
    const electronMainPath = path.join(repoRoot, 'flatpak', 'electron-main.mjs');

    const statStamp = (target: string) => {
      try {
        const s = fs.statSync(target);
        return `${s.size}:${Math.trunc(s.mtimeMs)}`;
      } catch {
        return 'missing';
      }
    };

    const fingerprint = [
      clientId,
      statStamp(distIndexPath),
      statStamp(electronServerPath),
      statStamp(electronMainPath),
      statStamp(buildScriptPath),
    ].join('|');

    const cacheHash = crypto.createHash('sha256').update(fingerprint).digest('hex').slice(0, 16);
    const cacheDir = path.join(os.tmpdir(), 'couchcast-appimage-cache');
    const cachedAppImagePath = path.join(cacheDir, `CouchCast-x86_64-${cacheHash}.AppImage`);

    if (fs.existsSync(cachedAppImagePath)) {
      return cachedAppImagePath;
    }

    const inFlight = configuredAppImageBuilds.get(cacheHash);
    if (inFlight) {
      return inFlight;
    }

    const buildPromise = (async () => {
      const stagingDir = path.join(
        os.tmpdir(),
        `couchcast-appimage-stage-${cacheHash}-${process.pid}`
      );
      try {
        fs.mkdirSync(cacheDir, { recursive: true });
        const args = [buildScriptPath];
        if (fs.existsSync(distIndexPath)) {
          args.push('--skip-vite');
        }
        await execFileAsync(process.execPath, args, {
          cwd: repoRoot,
          env: {
            ...process.env,
            COUCHCAST_APPIMAGE_OUT: cachedAppImagePath,
            COUCHCAST_STAGING_DIR: stagingDir,
            TWITCH_CLIENT_ID: clientId,
          },
          maxBuffer: 8 * 1024 * 1024,
        });

        // Prune older cached AppImage builds in os.tmpdir()
        try {
          for (const entry of fs.readdirSync(cacheDir)) {
            if (
              entry.startsWith('CouchCast-x86_64-') &&
              entry.endsWith('.AppImage') &&
              entry !== path.basename(cachedAppImagePath)
            ) {
              fs.rmSync(path.join(cacheDir, entry), { force: true });
            }
          }
        } catch {
          // ignore cache cleanup failures
        }

        return fs.existsSync(cachedAppImagePath) ? cachedAppImagePath : fallbackPath;
      } catch (error: unknown) {
        logOperationError('linux.configuredAppImageBuild', error);
        return fallbackPath;
      } finally {
        fs.rmSync(stagingDir, { recursive: true, force: true });
        configuredAppImageBuilds.delete(cacheHash);
      }
    })();

    configuredAppImageBuilds.set(cacheHash, buildPromise);
    return buildPromise;
  };

  if (linuxAppImagePath && getConfiguredServerClientId()) {
    void resolveConfiguredAppImagePath();
  }

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'org.couchcast.TwitchTV' });
  });

  app.get('/api/auth/session', async (req, res) => {
    try {
      purgeExpiredAuthState();
      let session = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });

      if (session) {
        const valid = await ensureFreshSessionToken(session);
        if (!valid) {
          session = null;
        } else {
          // Renew persistent 30-day HttpOnly session cookie on every session check
          setSessionCookie(req, res, session.sessionId);
        }
      }

      const clientOrigin = resolveFallbackRequestOrigin(req);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        capabilities: {
          hasServerClientId: Boolean(getConfiguredServerClientId()),
          redirectUri: resolveTwitchRedirectUri(process.env.APP_URL, clientOrigin),
        },
        authenticated: Boolean(session),
        ...(session ? { sessionToken: session.sessionId } : {}),
        session: toPublicAuthSession(session),
      });
    } catch (error: unknown) {
      logOperationError('api.auth.session', error);
      res.status(500).json({ error: 'Unable to check authentication session.' });
    }
  });

  app.post('/api/auth/twitch/device/start', async (_req, res) => {
    purgeExpiredAuthState();
    const resolved = resolveEffectiveClientId();
    if (!resolved.valid) {
      res.status(400).json({ error: resolved.error });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const form = new URLSearchParams({
        client_id: resolved.clientId,
        scopes: TWITCH_OAUTH_SCOPES.join(' '),
      });

      const upstream = await fetch('https://id.twitch.tv/oauth2/device', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });

      const rawBody = (await upstream.json().catch(() => ({}))) as {
        device_code?: string;
        user_code?: string;
        verification_uri?: string;
        expires_in?: number;
        interval?: number;
        message?: string;
      };

      if (!upstream.ok || !rawBody.device_code || !rawBody.user_code) {
        const msg =
          rawBody.message ||
          `Twitch rejected the device activation request (HTTP ${upstream.status}). Ensure TWITCH_CLIENT_ID is a Public client on dev.twitch.tv.`;
        logOperationError('api.auth.deviceStart', new Error(msg), { status: upstream.status });
        res
          .status(upstream.status >= 400 && upstream.status < 500 ? 400 : 502)
          .json({ error: msg });
        return;
      }

      const flowId = generateRandomToken(24);
      const expiresIn = Math.max(120, Number(rawBody.expires_in) || 1800);
      const intervalSec = Math.max(5, Number(rawBody.interval) || 5);
      const verificationUri = 'https://www.twitch.tv/activate';
      const verificationUriComplete =
        rawBody.verification_uri && rawBody.verification_uri.includes('device-code=')
          ? rawBody.verification_uri
          : `https://www.twitch.tv/activate?public=true&device-code=${encodeURIComponent(rawBody.user_code)}`;

      pendingDeviceFlows.set(flowId, {
        flowId,
        deviceCode: rawBody.device_code,
        clientId: resolved.clientId,
        expiresAt: Date.now() + expiresIn * 1000,
        intervalSec,
      });

      const qrDataUrl = await QRCode.toDataURL(verificationUriComplete, {
        width: 220,
        margin: 1,
        color: { dark: '#0B0E14', light: '#FFFFFF' },
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        flowId,
        userCode: rawBody.user_code,
        verificationUri,
        verificationUriComplete,
        qrDataUrl,
        expiresIn,
        intervalSec,
      });
    } catch (error: unknown) {
      logOperationError('api.auth.deviceStart', error);
      res.status(502).json({ error: 'Network error contacting Twitch device activation endpoint.' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/auth/twitch/device/poll', async (req, res) => {
    purgeExpiredAuthState();
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
    const pending = flowId ? pendingDeviceFlows.get(flowId) : undefined;
    if (!pending) {
      res.json({ status: 'expired', error: 'Activation code expired. Generate a new code.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const form = new URLSearchParams({
        client_id: pending.clientId,
        device_code: pending.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      });

      const upstream = await fetch('https://id.twitch.tv/oauth2/token', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });

      const data = (await upstream.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string[];
        message?: string;
        error?: string;
      };

      if (!upstream.ok) {
        const msg = String(data.message || data.error || '').toLowerCase();
        if (msg.includes('authorization_pending')) {
          res.json({ status: 'pending', intervalSec: pending.intervalSec });
          return;
        }
        if (msg.includes('slow_down')) {
          pending.intervalSec = Math.min(30, pending.intervalSec + 5);
          res.json({ status: 'slow_down', intervalSec: pending.intervalSec });
          return;
        }
        if (msg.includes('access_denied')) {
          pendingDeviceFlows.delete(flowId);
          res.json({ status: 'denied', error: 'Authorization was declined on Twitch.' });
          return;
        }
        if (msg.includes('expired') || msg.includes('invalid device code')) {
          pendingDeviceFlows.delete(flowId);
          res.json({ status: 'expired', error: 'Activation code expired. Generate a new code.' });
          return;
        }
        res.status(400).json({
          status: 'error',
          error: data.message || `Twitch polling returned HTTP ${upstream.status}.`,
        });
        return;
      }

      if (!data.access_token) {
        res.status(502).json({ status: 'error', error: 'Twitch did not return an access token.' });
        return;
      }

      const profile = await fetchTwitchUserProfile(data.access_token, pending.clientId);
      if (!profile) {
        res.status(502).json({
          status: 'error',
          error: 'Authorized on Twitch, but could not load your Twitch user profile.',
        });
        return;
      }

      const sessionId = generateRandomToken(32);
      const record: OAuthSessionRecord = {
        sessionId,
        clientId: pending.clientId,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || null,
        expiresAt: Date.now() + Math.max(300, Number(data.expires_in) || 14400) * 1000,
        scopes: Array.isArray(data.scope) ? data.scope : [...TWITCH_OAUTH_SCOPES],
        userId: profile.userId,
        login: profile.login,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
      };
      oauthSessions.set(sessionId, record);
      persistSessions();
      pendingDeviceFlows.delete(flowId);
      setSessionCookie(req, res, sessionId);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        status: 'authorized',
        sessionToken: sessionId,
        session: toPublicAuthSession(record),
      });
    } catch (error: unknown) {
      logOperationError('api.auth.devicePoll', error);
      res
        .status(502)
        .json({ status: 'error', error: 'Network error polling Twitch activation status.' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/auth/twitch/popup/url', (req, res) => {
    try {
      purgeExpiredAuthState();
      const resolved = resolveEffectiveClientId();
      if (!resolved.valid) {
        res.status(400).json({ error: resolved.error });
        return;
      }

      const clientOrigin =
        typeof req.body?.clientOrigin === 'string'
          ? req.body.clientOrigin
          : resolveFallbackRequestOrigin(req);
      const redirectUri = resolveTwitchRedirectUri(process.env.APP_URL, clientOrigin);
      const { codeVerifier, codeChallenge } = generatePkcePair();
      const state = generateRandomToken(24);

      pendingPkceFlows.set(state, {
        state,
        codeVerifier,
        clientId: resolved.clientId,
        redirectUri,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: resolved.clientId,
        redirect_uri: redirectUri,
        scope: TWITCH_OAUTH_SCOPES.join(' '),
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        force_verify: 'true',
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        url: `https://id.twitch.tv/oauth2/authorize?${params.toString()}`,
        redirectUri,
      });
    } catch (error: unknown) {
      logOperationError('api.auth.popupUrl', error);
      res.status(500).json({ error: 'Unable to construct Twitch authorization URL.' });
    }
  });

  const handleTwitchCallback = async (req: express.Request, res: express.Response) => {
    purgeExpiredAuthState();
    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    const errorDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    if (errorParam) {
      res.status(400).send(
        buildPopupCallbackHtml({
          type: 'COUCHCAST_TWITCH_AUTH_ERROR',
          error: errorDesc || `Twitch returned error: ${errorParam}`,
        })
      );
      return;
    }

    const pending = state ? pendingPkceFlows.get(state) : undefined;
    if (!code || !pending) {
      res.status(400).send(
        buildPopupCallbackHtml({
          type: 'COUCHCAST_TWITCH_AUTH_ERROR',
          error: 'Invalid or expired sign-in session. Please retry from CouchCast.',
        })
      );
      return;
    }

    pendingPkceFlows.delete(state);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const form = new URLSearchParams({
        client_id: pending.clientId,
        code,
        code_verifier: pending.codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: pending.redirectUri,
      });

      const tokenRes = await fetch('https://id.twitch.tv/oauth2/token', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });

      const tokenData = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string[];
        message?: string;
      };

      if (!tokenRes.ok || !tokenData.access_token) {
        logOperationError(
          'api.auth.popupCallback',
          new Error(tokenData.message || `Token exchange HTTP ${tokenRes.status}`)
        );
        res.status(400).send(
          buildPopupCallbackHtml({
            type: 'COUCHCAST_TWITCH_AUTH_ERROR',
            error:
              tokenData.message ||
              'Token exchange failed. Ensure the Client ID is a Public client with this callback URL registered.',
          })
        );
        return;
      }

      const profile = await fetchTwitchUserProfile(tokenData.access_token, pending.clientId);
      if (!profile) {
        res.status(502).send(
          buildPopupCallbackHtml({
            type: 'COUCHCAST_TWITCH_AUTH_ERROR',
            error: 'Signed into Twitch, but failed to load your Twitch profile.',
          })
        );
        return;
      }

      const sessionId = generateRandomToken(32);
      const record: OAuthSessionRecord = {
        sessionId,
        clientId: pending.clientId,
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token || null,
        expiresAt: Date.now() + Math.max(300, Number(tokenData.expires_in) || 14400) * 1000,
        scopes: Array.isArray(tokenData.scope) ? tokenData.scope : [...TWITCH_OAUTH_SCOPES],
        userId: profile.userId,
        login: profile.login,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
      };
      oauthSessions.set(sessionId, record);
      persistSessions();
      setSessionCookie(req, res, sessionId);

      res.send(
        buildPopupCallbackHtml({
          type: 'COUCHCAST_TWITCH_AUTH_SUCCESS',
          sessionToken: sessionId,
        })
      );
    } catch (error: unknown) {
      logOperationError('api.auth.popupCallback', error);
      res.status(502).send(
        buildPopupCallbackHtml({
          type: 'COUCHCAST_TWITCH_AUTH_ERROR',
          error: 'Network error completing Twitch OAuth callback.',
        })
      );
    } finally {
      clearTimeout(timer);
    }
  };

  app.get(['/auth/twitch/callback', '/auth/twitch/callback/'], handleTwitchCallback);

  app.post('/api/auth/logout', async (req, res) => {
    try {
      const session = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });
      if (session) {
        oauthSessions.delete(session.sessionId);
        persistSessions();
        void fetch('https://id.twitch.tv/oauth2/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: session.clientId,
            token: session.accessToken,
          }).toString(),
        }).catch(() => {
          // ignore best-effort revoke failures
        });
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (error: unknown) {
      logOperationError('api.auth.logout', error);
      res.status(500).json({ error: 'Unable to sign out cleanly.' });
    }
  });

  app.get('/api/auth/irc-credentials', async (req, res) => {
    try {
      const session = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });
      if (!session || !session.scopes.includes('chat:edit')) {
        res.status(401).json({ error: 'Authenticated Twitch chat session required.' });
        return;
      }
      const fresh = await ensureFreshSessionToken(session);
      if (!fresh) {
        res.status(401).json({ error: 'Twitch session expired. Please sign in again.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        login: session.login,
        displayName: session.displayName,
        oauthToken: session.accessToken,
      });
    } catch (error: unknown) {
      logOperationError('api.auth.ircCredentials', error);
      res.status(500).json({ error: 'Unable to fetch IRC credentials.' });
    }
  });

  app.post('/api/twitch/channels/status', async (req, res) => {
    try {
      const logins = Array.isArray(req.body?.logins) ? (req.body.logins as string[]) : [];
      const channels = await fetchChannelStatusesByLogins(logins);
      res.json({ count: channels.length, channels });
    } catch (error: unknown) {
      logOperationError('api.twitch.channelStatuses', error);
      res.status(500).json({ error: 'Failed to check channel live status.', channels: [] });
    }
  });

  app.get('/api/twitch/followed', async (req, res) => {
    try {
      const session = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });
      if (!session) {
        res
          .status(401)
          .json({ error: 'Twitch OAuth sign-in required for account follows.', channels: [] });
        return;
      }
      const [channels, helixFollowedLogins] = await Promise.all([
        fetchHelixFollowedStreams(session),
        fetchHelixFollowedLogins(session),
      ]);
      const mergedLogins = Array.from(
        new Set([
          ...helixFollowedLogins,
          ...channels
            .map((c) => ((c as { login?: string }).login || '').toLowerCase())
            .filter(Boolean),
        ])
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ count: channels.length, channels, followedLogins: mergedLogins });
    } catch (error: unknown) {
      logOperationError('api.twitch.followed', error);
      res.status(500).json({ error: 'Failed to fetch followed live streams.', channels: [] });
    }
  });

  app.get('/api/twitch/live', async (_req, res) => {
    try {
      const channels = await fetchLiveTwitchDirectory();
      res.json({ count: channels.length, channels });
    } catch (error: unknown) {
      logOperationError('api.twitch.live', error);
      res.status(500).json({ error: 'Failed to fetch live Twitch streams.', channels: [] });
    }
  });

  app.get('/api/twitch/hls/:login.m3u8', async (req, res) => {
    const login = String(req.params.login || '').trim();
    if (!CHANNEL_LOGIN_RE.test(login)) {
      res.status(400).json({ error: 'Invalid Twitch channel login.' });
      return;
    }

    try {
      const lowLatency = req.query.low_latency !== '0';
      const result = await fetchTwitchHlsPlaylist(login, lowLatency);
      if (result.status === 'offline') {
        res.status(404).json({ error: result.error, offline: true });
        return;
      }
      if (result.status !== 'ok' || !result.playlist) {
        res.status(502).json({ error: result.error || 'Unable to fetch Twitch HLS playlist.' });
        return;
      }
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.playlist);
    } catch (error: unknown) {
      logOperationError('api.twitch.hls', error, { login });
      res.status(500).json({ error: 'Unexpected error loading Twitch HLS stream.' });
    }
  });

  app.get('/api/twitch/variant', async (req, res) => {
    const rawUrl = typeof req.query.u === 'string' ? req.query.u.trim() : '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Invalid playlist URL.' });
      return;
    }

    if (
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.port !== '' ||
      !/^[a-z0-9-]+\.playlist\.ttvnw\.net$/i.test(parsed.hostname) ||
      !parsed.pathname.startsWith('/v1/playlist/')
    ) {
      res.status(400).json({ error: 'Disallowed upstream playlist host.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: 'error',
        headers: { 'User-Agent': 'CouchCast-Fedora-Flatpak/1.0' },
      });

      if (!upstream.ok) {
        logOperationError('api.twitch.variant', new Error(`Variant HTTP ${upstream.status}`), {
          host: parsed.hostname,
        });
        res
          .status(upstream.status)
          .json({ error: `Twitch variant playlist returned HTTP ${upstream.status}.` });
        return;
      }

      const rawBody = await upstream.text();
      const stripped = stripTwitchAdSlateSegments(rawBody);
      const lowLatency = req.query.ll === '1';
      const body = lowLatency ? optimizeTwitchLowLatencyPlaylist(stripped) : stripped;
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(body);
    } catch (error: unknown) {
      logOperationError('api.twitch.variant', error, { host: parsed.hostname });
      res.status(502).json({ error: 'Failed to fetch Twitch variant playlist.' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/twitch/channel/:login/events', async (req, res) => {
    const login = String(req.params.login || '').trim().toLowerCase();
    if (!CHANNEL_LOGIN_RE.test(login)) {
      res.status(400).json({ error: 'Invalid Twitch channel login.' });
      return;
    }

    try {
      const events = await fetchChannelActiveEvents(login);
      res.setHeader('Cache-Control', 'no-store');
      res.json(events);
    } catch (error: unknown) {
      logOperationError('api.twitch.channelEvents', error, { login });
      res.json({ poll: null, hypeTrain: null, pinnedMessage: null });
    }
  });

  app.get('/api/twitch/channel/:login/raid-config', async (req, res) => {
    const login = String(req.params.login || '').trim().toLowerCase();
    if (!CHANNEL_LOGIN_RE.test(login)) {
      res.status(400).json({ error: 'Invalid Twitch channel login.' });
      return;
    }

    try {
      const channelId = await resolveTwitchBroadcasterId(login);
      const session = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });
      const eventSubReady = Boolean(session && getConfiguredServerClientId());
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        login,
        channelId,
        publicWebClientId: TWITCH_PUBLIC_WEB_CLIENT_ID,
        eventSubReady,
      });
    } catch (error: unknown) {
      logOperationError('api.twitch.raidConfig', error, { login });
      res.status(500).json({
        login,
        channelId: null,
        publicWebClientId: TWITCH_PUBLIC_WEB_CLIENT_ID,
        eventSubReady: false,
      });
    }
  });

  app.post('/api/twitch/eventsub/raid', async (req, res) => {
    try {
      const login = String(req.body?.channelLogin || '').trim().toLowerCase();
      const sessionId = String(req.body?.sessionId || '').trim();
      if (!CHANNEL_LOGIN_RE.test(login)) {
        res.status(400).json({ error: 'Invalid Twitch channel login.' });
        return;
      }
      if (!/^[A-Za-z0-9_-]{8,160}$/.test(sessionId)) {
        res.status(400).json({ error: 'Invalid EventSub WebSocket session ID.' });
        return;
      }

      const clientId = getConfiguredServerClientId();
      const session = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });
      if (!clientId || !session) {
        res.status(401).json({ error: 'Authenticated Twitch session required for EventSub.' });
        return;
      }

      const fresh = await ensureFreshSessionToken(session);
      if (!fresh) {
        res.status(401).json({ error: 'Twitch session expired.' });
        return;
      }

      const channelId = await resolveTwitchBroadcasterId(login);
      if (!channelId) {
        res.status(404).json({ error: `Unable to resolve channel ID for @${login}.` });
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const subRes = await fetch('https://api.twitch.tv/helix/eventsub/subscriptions', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Client-Id': clientId,
            Authorization: `Bearer ${session.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            type: 'channel.raid',
            version: '1',
            condition: {
              from_broadcaster_user_id: channelId,
            },
            transport: {
              method: 'websocket',
              session_id: sessionId,
            },
          }),
        });

        if (!subRes.ok) {
          res.status(subRes.status).json({
            ok: false,
            error: `Twitch EventSub subscription rejected (HTTP ${subRes.status}).`,
          });
          return;
        }

        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, channelId });
      } finally {
        clearTimeout(timer);
      }
    } catch (error: unknown) {
      logOperationError('api.twitch.eventsubRaid', error);
      res.status(500).json({ ok: false, error: 'Unable to subscribe to outgoing raid events.' });
    }
  });

  app.get('/api/twitch/channel/:login/info', async (req, res) => {
    const login = String(req.params.login || '').trim().toLowerCase();
    if (!CHANNEL_LOGIN_RE.test(login)) {
      res.status(400).json({ error: 'Invalid Twitch channel login.' });
      return;
    }

    try {
      const info = await fetchTwitchChannelInfoAndVods(login);
      if (!info) {
        res.status(404).json({ error: `Channel @${login} could not be loaded.` });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(info);
    } catch (error: unknown) {
      logOperationError('api.twitch.channelInfo', error, { login });
      res.status(500).json({ error: 'Unable to fetch Twitch channel info.' });
    }
  });

  app.get('/api/twitch/vod/:vodId.m3u8', async (req, res) => {
    const vodId = String(req.params.vodId || '').trim();
    if (!VOD_ID_RE.test(vodId)) {
      res.status(400).json({ error: 'Invalid Twitch VOD id.' });
      return;
    }

    try {
      const result = await fetchTwitchVodPlaylist(vodId);
      if (result.status === 'offline') {
        res.status(404).json({ error: result.error, offline: true });
        return;
      }
      if (result.status !== 'ok' || !result.playlist) {
        res.status(502).json({ error: result.error || 'Unable to load Twitch VOD playlist.' });
        return;
      }
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.playlist);
    } catch (error: unknown) {
      logOperationError('api.twitch.vodHls', error, { vodId });
      res.status(500).json({ error: 'Unexpected error loading Twitch VOD.' });
    }
  });

  app.get('/api/twitch/vod-variant', async (req, res) => {
    const rawUrl = typeof req.query.u === 'string' ? req.query.u.trim() : '';
    const parsed = isAllowedVodCloudfrontUrl(rawUrl);
    if (!parsed || !parsed.pathname.endsWith('.m3u8')) {
      res.status(400).json({ error: 'Disallowed VOD variant playlist URL.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: 'error',
        headers: { 'User-Agent': 'CouchCast-Fedora-Flatpak/1.0' },
      });

      if (!upstream.ok) {
        res
          .status(upstream.status)
          .json({ error: `Twitch VOD variant returned HTTP ${upstream.status}.` });
        return;
      }

      const rawPlaylist = await upstream.text();
      const rewritten = rawPlaylist
        .replace(
          /URI="([^"]+)"/gi,
          (_match, uri: string) => {
            try {
              const abs = new URL(uri, parsed).toString();
              return isAllowedVodCloudfrontUrl(abs)
                ? `URI="/api/twitch/vod-seg?u=${encodeURIComponent(abs)}"`
                : `URI="${uri}"`;
            } catch {
              return `URI="${uri}"`;
            }
          }
        )
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) return line;
          try {
            const abs = new URL(trimmed, parsed).toString();
            if (isAllowedVodCloudfrontUrl(abs)) {
              return `/api/twitch/vod-seg?u=${encodeURIComponent(abs)}`;
            }
          } catch {
            // keep line untouched
          }
          return line;
        })
        .join('\n');

      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
    } catch (error: unknown) {
      logOperationError('api.twitch.vodVariant', error, { host: parsed.hostname });
      res.status(502).json({ error: 'Failed to fetch Twitch VOD variant playlist.' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/twitch/vod-seg', async (req, res) => {
    const rawUrl = typeof req.query.u === 'string' ? req.query.u.trim() : '';
    const parsed = isAllowedVodCloudfrontUrl(rawUrl);
    if (!parsed) {
      res.status(400).json({ error: 'Disallowed VOD segment URL.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: 'error',
        headers: { 'User-Agent': 'CouchCast-Fedora-Flatpak/1.0' },
      });

      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'video/mp2t';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=300');
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (error: unknown) {
      logOperationError('api.twitch.vodSeg', error, { host: parsed.hostname });
      if (!res.headersSent) {
        res.status(502).json({ error: 'Failed to fetch Twitch VOD segment.' });
      }
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/bttv/global', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      if (forceRefresh) {
        bttvGlobalCache.entry = null;
      }
      const result = await getGlobalBttvEmotes({ forceRefresh });
      res.json({
        source: result.live ? 'betterttv-v3' : 'bundled-fallback',
        partial: result.partial,
        count: result.emotes.length,
        providers: result.providers,
        emotes: result.emotes,
      });
    } catch (error: unknown) {
      logOperationError('api.bttv.global', error);
      res.status(500).json({ error: 'Failed to load global BetterTTV emotes.' });
    }
  });

  app.get('/api/twitch/badges/:login', async (req, res) => {
    const login = String(req.params.login || '').trim();
    if (!CHANNEL_LOGIN_RE.test(login)) {
      res.status(400).json({ error: 'Invalid Twitch channel login.' });
      return;
    }

    try {
      const result = await fetchTwitchChannelBadges(login);
      res.json({
        channel: login.toLowerCase(),
        global: result.global,
        channelBadges: result.channelBadges,
      });
    } catch (error: unknown) {
      logOperationError('api.twitch.badges', error, { login });
      res.status(500).json({ error: 'Failed to load Twitch channel badges.' });
    }
  });

  app.get('/api/bttv/channel/:login', async (req, res) => {
    const login = String(req.params.login || '').trim();
    if (!CHANNEL_LOGIN_RE.test(login)) {
      res.status(400).json({ error: 'Invalid Twitch channel login.' });
      return;
    }

    try {
      res.setHeader('Cache-Control', 'no-store');
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const cleanLogin = login.toLowerCase();
      if (forceRefresh) {
        bttvChannelCache.delete(cleanLogin);
        twitchUserCache.delete(cleanLogin);
      }
      const oauthSession = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });
      const result = await getChannelBttvEmotes(cleanLogin, { forceRefresh, oauthSession });
      res.json({
        channel: cleanLogin,
        source: result.live ? 'betterttv-v3' : 'bundled-fallback',
        partial: result.partial,
        count: result.emotes.length,
        providers: result.providers,
        emotes: result.emotes,
      });
    } catch (error: unknown) {
      logOperationError('api.bttv.channel', error, { login });
      res.status(500).json({ error: 'Failed to load channel BetterTTV emotes.' });
    }
  });

  app.post('/api/bttv/reload', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const rawChannel =
        req.body && typeof req.body === 'object' && typeof req.body.channelLogin === 'string'
          ? req.body.channelLogin.trim()
          : '';
      if (rawChannel && !CHANNEL_LOGIN_RE.test(rawChannel)) {
        res.status(400).json({ error: 'Invalid Twitch channel login.' });
        return;
      }

      const cleanChannel = rawChannel ? rawChannel.toLowerCase() : null;
      bttvGlobalCache.entry = null;
      bttvChannelCache.clear();
      twitchUserCache.clear();

      const oauthSession = getSessionFromRequest(req, {
        allowDesktopFallback: true,
        runtimeMode,
      });

      const globalResult = await getGlobalBttvEmotes({ forceRefresh: true });
      const channelResult = cleanChannel
        ? await getChannelBttvEmotes(cleanChannel, { forceRefresh: true, oauthSession })
        : null;

      const live = channelResult ? globalResult.live || channelResult.live : globalResult.live;
      const partial = channelResult
        ? globalResult.partial || channelResult.partial
        : globalResult.partial;

      res.json({
        ok: true,
        live,
        partial,
        source: live ? 'betterttv-v3' : 'bundled-fallback',
        globalCount: globalResult.emotes.length,
        channelCount: channelResult ? channelResult.emotes.length : 0,
        channelLogin: cleanChannel,
        providers: {
          global: globalResult.providers,
          ...(channelResult ? { channel: channelResult.providers } : {}),
        },
        reloadedAt: Date.now(),
      });
    } catch (error: unknown) {
      logOperationError('api.bttv.reload', error);
      res.status(500).json({ error: 'Failed to reload BTTV / 7TV / FFZ emotes.' });
    }
  });

  app.get('/api/flatpak/files', (_req, res) => {
    try {
      const files: FlatpakManifestFile[] = [];
      for (const spec of FLATPAK_FILE_SPECS) {
        const content = readConfinedFlatpakFile(flatpakDir, spec.filename);
        if (content !== null) {
          files.push({
            filename: spec.filename,
            path: `flatpak/${spec.filename}`,
            language: spec.language,
            description: spec.description,
            content,
          });
        }
      }
      res.json({
        appId: 'org.couchcast.TwitchTV',
        targetOs: 'Fedora Linux 41+ (Workstation / Silverblue / Kinoite)',
        runtime: 'org.freedesktop.Platform 24.08',
        files,
      });
    } catch (error: unknown) {
      logOperationError('api.flatpak.files', error);
      res.status(500).json({ error: 'Failed to read Flatpak packaging files.' });
    }
  });

  app.get('/api/flatpak/bundle.tar', (_req, res) => {
    try {
      const entries = FLATPAK_FILE_SPECS.flatMap((spec) => {
        const content = readConfinedFlatpakFile(flatpakDir, spec.filename);
        if (content === null) return [];
        return [
          {
            name: `couchcast-fedora-flatpak/flatpak/${spec.filename}`,
            content,
            mode: spec.mode,
          },
        ];
      });

      const tarBytes = createTarArchive(entries);
      res.setHeader('Content-Type', 'application/x-tar');
      res.setHeader('Content-Disposition', 'attachment; filename="couchcast-fedora-flatpak.tar"');
      res.setHeader('Content-Length', String(tarBytes.byteLength));
      res.send(Buffer.from(tarBytes));
    } catch (error: unknown) {
      logOperationError('api.flatpak.bundle', error);
      res.status(500).json({ error: 'Failed to generate Fedora Flatpak tar archive.' });
    }
  });

  const APPIMAGE_CHUNK_MAX_BYTES = 8 * 1024 * 1024;

  app.get('/api/linux/status', async (_req, res) => {
    try {
      const resolvedAppImage = await resolveConfiguredAppImagePath();
      const exists = Boolean(resolvedAppImage && fs.existsSync(resolvedAppImage));
      const sizeBytes = exists ? fs.statSync(resolvedAppImage).size : null;
      res.json({
        available: exists,
        filename: 'CouchCast-x86_64.AppImage',
        sizeBytes,
        chunkSizeBytes: APPIMAGE_CHUNK_MAX_BYTES,
        hasConfiguredClientId: Boolean(getConfiguredServerClientId()),
      });
    } catch (error: unknown) {
      logOperationError('api.linux.status', error);
      res.status(500).json({
        available: false,
        filename: 'CouchCast-x86_64.AppImage',
        sizeBytes: null,
        chunkSizeBytes: APPIMAGE_CHUNK_MAX_BYTES,
        hasConfiguredClientId: Boolean(getConfiguredServerClientId()),
      });
    }
  });

  app.get('/api/linux/chunk', async (req, res) => {
    try {
      const resolvedAppImage = await resolveConfiguredAppImagePath();
      if (!resolvedAppImage || !fs.existsSync(resolvedAppImage)) {
        res.status(404).json({
          error: 'CouchCast-x86_64.AppImage not found. Run npm run build:appimage to generate it.',
        });
        return;
      }

      const stat = fs.statSync(resolvedAppImage);
      const offset = Number(req.query.offset);
      const requestedLength = Number(req.query.length || APPIMAGE_CHUNK_MAX_BYTES);

      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset >= stat.size ||
        !Number.isSafeInteger(requestedLength) ||
        requestedLength < 1 ||
        requestedLength > APPIMAGE_CHUNK_MAX_BYTES
      ) {
        res.status(400).json({ error: 'Invalid chunk offset or length.' });
        return;
      }

      const end = Math.min(stat.size - 1, offset + requestedLength - 1);
      const byteLength = end - offset + 1;

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(byteLength));
      res.setHeader('Cache-Control', 'no-store');

      const stream = fs.createReadStream(resolvedAppImage, { start: offset, end });
      stream.on('error', (err) => {
        logOperationError('api.linux.chunkStream', err, { offset, byteLength });
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to read AppImage chunk.' });
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
    } catch (error: unknown) {
      logOperationError('api.linux.chunk', error);
      res.status(500).json({ error: 'Failed to serve AppImage chunk.' });
    }
  });

  app.get('/api/linux/CouchCast-x86_64.AppImage', async (req, res) => {
    try {
      const resolvedAppImage = await resolveConfiguredAppImagePath();
      if (!resolvedAppImage || !fs.existsSync(resolvedAppImage)) {
        res.status(404).json({
          error: 'CouchCast-x86_64.AppImage not found. Run npm run build:appimage to generate it.',
        });
        return;
      }

      if (req.method === 'HEAD') {
        const stat = fs.statSync(resolvedAppImage);
        res.setHeader('Content-Type', 'application/x-executable');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="CouchCast-x86_64.AppImage"'
        );
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Accept-Ranges', 'bytes');
        res.status(200).end();
        return;
      }

      res.download(resolvedAppImage, 'CouchCast-x86_64.AppImage', (err) => {
        if (err) {
          logOperationError('api.linux.appImageStream', err);
        }
      });
    } catch (error: unknown) {
      logOperationError('api.linux.appImageDownload', error);
      res.status(500).json({ error: 'Failed to serve CouchCast-x86_64.AppImage.' });
    }
  });

  app.get('/api/updates/status', (_req, res) => {
    try {
      res.json(updateManager.getStatus());
    } catch (error: unknown) {
      logOperationError('api.updates.status', error);
      res.status(500).json({ error: 'Unable to load update status.' });
    }
  });

  app.post('/api/updates/config', (req, res) => {
    try {
      const status = updateManager.setGithubRepo(req.body?.githubRepo);
      res.json(status);
    } catch (error: unknown) {
      const statusCode = error instanceof UpdateManagerError ? error.statusCode : 400;
      const message =
        error instanceof Error ? error.message : 'Unable to save update repository settings.';
      res.status(statusCode).json({ error: message, status: updateManager.getStatus() });
    }
  });

  app.post('/api/updates/check', async (req, res) => {
    try {
      const status = await updateManager.checkForUpdates(req.body?.githubRepo);
      res.json(status);
    } catch (error: unknown) {
      const statusCode = error instanceof UpdateManagerError ? error.statusCode : 502;
      const message =
        error instanceof Error ? error.message : 'Unable to check GitHub Releases.';
      res.status(statusCode).json({ error: message, status: updateManager.getStatus() });
    }
  });

  app.post('/api/updates/install', async (_req, res) => {
    try {
      const status = await updateManager.installLatestUpdate();
      res.json(status);
    } catch (error: unknown) {
      const statusCode = error instanceof UpdateManagerError ? error.statusCode : 500;
      const message =
        error instanceof Error ? error.message : 'Unable to download and verify update bundle.';
      res.status(statusCode).json({ error: message, status: updateManager.getStatus() });
    }
  });

  app.post('/api/updates/update-now', async (_req, res) => {
    try {
      const status = await updateManager.checkAndUpdate();
      res.json(status);
    } catch (error: unknown) {
      const statusCode = error instanceof UpdateManagerError ? error.statusCode : 502;
      const message =
        error instanceof Error ? error.message : 'Unable to update CouchCast right now.';
      res.status(statusCode).json({ error: message, status: updateManager.getStatus() });
    }
  });

  app.post('/api/updates/restore', (_req, res) => {
    try {
      const status = updateManager.restoreBuiltinVersion();
      res.json(status);
    } catch (error: unknown) {
      logOperationError('api.updates.restore', error);
      res.status(500).json({ error: 'Unable to restore built-in AppImage version.' });
    }
  });

  app.post('/api/updates/restart', (req, res) => {
    try {
      const candidate = (req.body as { resumeStream?: unknown } | undefined)?.resumeStream;
      const sanitizedResume = sanitizeUpdateResumeStream(candidate);
      writeUpdateResumeStream(sanitizedResume);
      res.json(updateManager.requestRestart());
    } catch (error: unknown) {
      logOperationError('api.updates.restart', error);
      res.status(500).json({ error: 'Unable to restart CouchCast.' });
    }
  });

  app.get('/api/updates/resume-stream', (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const resumeStream = consumeActiveUpdateResumeStream();
      res.json({ resumeStream });
    } catch (error: unknown) {
      logOperationError('api.updates.resumeStream', error);
      res.status(500).json({ error: 'Unable to read update resume stream.' });
    }
  });

  app.post('/api/updates/handoff-ack', (_req, res) => {
    try {
      const marked = markUpdateHandoffReady();
      onHandoffAck?.();
      res.json({ ok: true, marked });
    } catch (error: unknown) {
      logOperationError('api.updates.handoffAck', error);
      res.status(500).json({ error: 'Unable to acknowledge update handoff.' });
    }
  });

  app.post('/api/app/quit', (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, mode: runtimeMode });
      if (runtimeMode === 'electron') {
        setTimeout(() => {
          if (typeof onRequestQuit === 'function') {
            onRequestQuit();
            return;
          }
          // Fallback when an updated override bundle runs inside an older Electron shell
          try {
            const reqFn = Function('return require')() as (id: string) => {
              app?: { exit?: (code?: number) => void };
              BrowserWindow?: { getAllWindows?: () => Array<{ isDestroyed: () => boolean; destroy: () => void }> };
            };
            const electronMod = reqFn('electron');
            const wins = electronMod?.BrowserWindow?.getAllWindows?.() ?? [];
            for (const win of wins) {
              if (!win.isDestroyed()) {
                win.destroy();
              }
            }
            if (typeof electronMod?.app?.exit === 'function') {
              electronMod.app.exit(0);
              return;
            }
          } catch {
            // fall through to process.exit
          }
          process.exit(0);
        }, 60);
      }
    } catch (error: unknown) {
      logOperationError('api.app.quit', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Unable to close CouchCast.' });
      }
    }
  });

  app.get('/api/preferences', (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(loadUserPreferences());
    } catch (error: unknown) {
      logOperationError('api.preferences.get', error);
      res.status(500).json({ error: 'Unable to load saved preferences.' });
    }
  });

  app.put('/api/preferences', (req, res) => {
    try {
      const payload =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body) && 'snapshot' in req.body
          ? (req.body as { snapshot?: unknown }).snapshot
          : req.body;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        res.status(400).json({ error: 'Invalid preferences payload.' });
        return;
      }
      const snapshot = saveUserPreferences(payload);
      syncPinnedAlertsConfigFile({
        snapshot,
        clientId: getConfiguredServerClientId(),
      });
      res.json({ ok: true, snapshot });
    } catch (error: unknown) {
      logOperationError('api.preferences.put', error);
      res.status(500).json({ error: 'Unable to save preferences.' });
    }
  });

  app.delete('/api/preferences', (_req, res) => {
    try {
      clearUserPreferences();
      syncPinnedAlertsConfigFile({
        snapshot: loadUserPreferences().snapshot,
        clientId: getConfiguredServerClientId(),
      });
      res.json({ ok: true });
    } catch (error: unknown) {
      logOperationError('api.preferences.delete', error);
      res.status(500).json({ error: 'Unable to clear saved preferences.' });
    }
  });

  // Loopback-only controls for the standalone background live-streamer watcher service
  const requireLoopbackForWatcher = (
    req: express.Request,
    res: express.Response
  ): boolean => {
    if (runtimeMode === 'electron' && !isLoopbackRequest(req)) {
      res.status(403).json({ error: 'Background watcher controls are restricted to local requests.' });
      return false;
    }
    return true;
  };

  app.get('/api/live-watcher/status', async (req, res) => {
    if (!requireLoopbackForWatcher(req, res)) return;
    try {
      res.setHeader('Cache-Control', 'no-store');
      const status = await getLiveWatcherHealthStatus({ runtimeMode });
      res.json(status);
    } catch (error: unknown) {
      logOperationError('api.liveWatcher.status', error);
      res.status(500).json({ error: 'Unable to read background watcher status.' });
    }
  });

  app.post('/api/live-watcher/enable', async (req, res) => {
    if (!requireLoopbackForWatcher(req, res)) return;
    try {
      const { snapshot } = loadUserPreferences();
      const result = await installAndEnableLiveWatcher({
        runtimeMode,
        flatpakDir,
        snapshot,
        clientId: getConfiguredServerClientId(),
      });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (error: unknown) {
      logOperationError('api.liveWatcher.enable', error);
      res.status(500).json({ error: 'Unable to enable background watcher service.' });
    }
  });

  app.post('/api/live-watcher/disable', async (req, res) => {
    if (!requireLoopbackForWatcher(req, res)) return;
    try {
      const result = await stopAndDisableLiveWatcher({ runtimeMode });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (error: unknown) {
      logOperationError('api.liveWatcher.disable', error);
      res.status(500).json({ error: 'Unable to stop background watcher service.' });
    }
  });

  app.post('/api/live-watcher/test', async (req, res) => {
    if (!requireLoopbackForWatcher(req, res)) return;
    try {
      const requestedLogin =
        req.body && typeof req.body === 'object' && typeof (req.body as { login?: unknown }).login === 'string'
          ? (req.body as { login: string }).login
          : undefined;
      const { snapshot } = loadUserPreferences();
      const result = await sendTestLiveAlert({
        runtimeMode,
        flatpakDir,
        snapshot,
        requestedLogin,
      });
      res.json(result);
    } catch (error: unknown) {
      logOperationError('api.liveWatcher.test', error);
      res.status(500).json({ error: 'Unable to send test live notification.' });
    }
  });

  app.delete('/api/live-watcher/alerts', async (req, res) => {
    if (!requireLoopbackForWatcher(req, res)) return;
    try {
      const status = await clearBuildSlateAlertsFeed({ runtimeMode });
      res.json({ ok: true, status });
    } catch (error: unknown) {
      logOperationError('api.liveWatcher.clearAlerts', error);
      res.status(500).json({ error: 'Unable to clear alerts feed.' });
    }
  });

  return app;
}
