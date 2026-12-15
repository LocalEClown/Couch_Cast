import type { BttvEmote } from '../types/twitch';

export const EMOTE_CACHE_TTL_MS = 10 * 60 * 1000;
export const EMOTE_PARTIAL_CACHE_TTL_MS = 15 * 1000;
export const EMOTE_RETRY_DELAYS_MS = [2000, 5000, 12000, 25000, 45000] as const;

export interface EmoteProviderCounts {
  bttv: number;
  sevenTv: number;
  ffz: number;
}

export interface EmoteCachePolicyResult {
  shouldCache: boolean;
  ttlMs: number;
  live: boolean;
  partial: boolean;
}

/**
 * Computes safe backend cache TTL for BTTV / 7TV / FFZ emote fetches.
 * Never caches empty responses caused by upstream/network failures so transient errors recover immediately.
 */
export function computeEmoteFetchCachePolicy(params: {
  emoteCount: number;
  hadTransportError: boolean;
  hadHttpFailure?: boolean;
  isGlobal?: boolean;
}): EmoteCachePolicyResult {
  const anyFailure = Boolean(params.hadTransportError || params.hadHttpFailure);
  if (params.emoteCount <= 0) {
    if (params.isGlobal || anyFailure) {
      return {
        shouldCache: false,
        ttlMs: 0,
        live: false,
        partial: anyFailure,
      };
    }
    // Channel cleanly returned 0 emotes with no transport or HTTP errors (e.g., 404/empty sets)
    return {
      shouldCache: true,
      ttlMs: EMOTE_CACHE_TTL_MS,
      live: true,
      partial: false,
    };
  }

  if (anyFailure) {
    return {
      shouldCache: true,
      ttlMs: EMOTE_PARTIAL_CACHE_TTL_MS,
      live: true,
      partial: true,
    };
  }

  return {
    shouldCache: true,
    ttlMs: EMOTE_CACHE_TTL_MS,
    live: true,
    partial: false,
  };
}

/**
 * Counts how many emotes come from each third-party provider.
 */
export function countEmotesByProvider(emotes: readonly BttvEmote[]): EmoteProviderCounts {
  let bttv = 0;
  let sevenTv = 0;
  let ffz = 0;
  for (const e of emotes) {
    if (e.provider === '7tv') sevenTv += 1;
    else if (e.provider === 'ffz') ffz += 1;
    else bttv += 1;
  }
  return { bttv, sevenTv, ffz };
}

/**
 * Returns true if the response only contains bundled fallback emotes (or failed) and should be retried.
 */
export function shouldRetryEmoteResponse(source: string | undefined, ok: boolean): boolean {
  if (!ok) return true;
  return source === 'bundled-fallback';
}

/**
 * Computes bounded exponential backoff delay before automatically retrying an emote fetch.
 */
export function getEmoteRetryDelayMs(attemptIndex: number): number {
  const safeIdx = Math.max(0, Math.min(EMOTE_RETRY_DELAYS_MS.length - 1, Math.floor(attemptIndex)));
  return EMOTE_RETRY_DELAYS_MS[safeIdx];
}

export interface EmoteReloadApiResponse {
  ok?: boolean;
  live?: boolean;
  partial?: boolean;
  source?: string;
  globalCount?: number;
  channelCount?: number;
  channelLogin?: string | null;
  providers?: {
    global?: EmoteProviderCounts;
    channel?: EmoteProviderCounts;
  };
}

/**
 * Builds a concise plain-language status summary after a Force Reload Emotes action.
 */
export function formatEmoteReloadStatusMessage(
  data: EmoteReloadApiResponse | null,
  channelDisplayName?: string | null
): { ok: boolean; message: string } {
  if (!data || data.ok === false) {
    return {
      ok: false,
      message: 'Could not reach emote servers. Using cached fallback emotes for now.',
    };
  }

  if (data.live === false || data.source === 'bundled-fallback') {
    return {
      ok: false,
      message:
        'Emote servers did not respond (BTTV / 7TV / FFZ). Check internet connection and try again.',
    };
  }

  const globalCount = typeof data.globalCount === 'number' ? data.globalCount : 0;
  const channelCount = typeof data.channelCount === 'number' ? data.channelCount : 0;
  const hasChannel = Boolean(data.channelLogin);
  const partialSuffix = data.partial ? ' (some providers responded slowly)' : '';

  if (hasChannel) {
    const label = channelDisplayName?.trim() || data.channelLogin;
    return {
      ok: true,
      message: `Reloaded ${globalCount} global + ${channelCount} ${label} emotes (BTTV · 7TV · FFZ)${partialSuffix}.`,
    };
  }

  return {
    ok: true,
    message: `Reloaded ${globalCount} global emotes (BTTV · 7TV · FFZ)${partialSuffix}.`,
  };
}
