import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEmoteFetchCachePolicy,
  countEmotesByProvider,
  EMOTE_CACHE_TTL_MS,
  EMOTE_PARTIAL_CACHE_TTL_MS,
  formatEmoteReloadStatusMessage,
  getEmoteRetryDelayMs,
  shouldRetryEmoteResponse,
} from './emoteReload.ts';
import type { BttvEmote } from '../types/twitch.ts';

test('computeEmoteFetchCachePolicy never caches empty responses after transport or HTTP failures', () => {
  assert.deepEqual(
    computeEmoteFetchCachePolicy({
      emoteCount: 0,
      hadTransportError: true,
      hadHttpFailure: false,
      isGlobal: false,
    }),
    { shouldCache: false, ttlMs: 0, live: false, partial: true }
  );

  assert.deepEqual(
    computeEmoteFetchCachePolicy({
      emoteCount: 0,
      hadTransportError: false,
      hadHttpFailure: true,
      isGlobal: false,
    }),
    { shouldCache: false, ttlMs: 0, live: false, partial: true }
  );

  assert.deepEqual(
    computeEmoteFetchCachePolicy({
      emoteCount: 0,
      hadTransportError: false,
      hadHttpFailure: false,
      isGlobal: true,
    }),
    { shouldCache: false, ttlMs: 0, live: false, partial: false }
  );
});

test('computeEmoteFetchCachePolicy uses short TTL on partial failures and full TTL on clean fetches', () => {
  assert.deepEqual(
    computeEmoteFetchCachePolicy({
      emoteCount: 75,
      hadTransportError: false,
      hadHttpFailure: true,
      isGlobal: true,
    }),
    { shouldCache: true, ttlMs: EMOTE_PARTIAL_CACHE_TTL_MS, live: true, partial: true }
  );

  assert.deepEqual(
    computeEmoteFetchCachePolicy({
      emoteCount: 134,
      hadTransportError: false,
      hadHttpFailure: false,
      isGlobal: true,
    }),
    { shouldCache: true, ttlMs: EMOTE_CACHE_TTL_MS, live: true, partial: false }
  );

  assert.deepEqual(
    computeEmoteFetchCachePolicy({
      emoteCount: 0,
      hadTransportError: false,
      hadHttpFailure: false,
      isGlobal: false,
    }),
    { shouldCache: true, ttlMs: EMOTE_CACHE_TTL_MS, live: true, partial: false }
  );
});

test('countEmotesByProvider tallies BTTV, 7TV, and FFZ accurately', () => {
  const make = (code: string, provider: BttvEmote['provider']): BttvEmote => ({
    id: code,
    code,
    imageType: 'webp',
    animated: false,
    provider,
    source: 'bttv-global',
    url: `https://example.com/${code}`,
    fallbackColor: '#fff',
    fallbackLabel: code,
  });

  assert.deepEqual(
    countEmotesByProvider([
      make('CatJAM', 'bttv'),
      make('Clap', 'bttv'),
      make('xdd', '7tv'),
      make('KKona', 'ffz'),
    ]),
    { bttv: 2, sevenTv: 1, ffz: 1 }
  );
});

test('shouldRetryEmoteResponse and getEmoteRetryDelayMs handle transient fallback & backoff', () => {
  assert.equal(shouldRetryEmoteResponse('betterttv-v3', true), false);
  assert.equal(shouldRetryEmoteResponse('bundled-fallback', true), true);
  assert.equal(shouldRetryEmoteResponse(undefined, false), true);

  assert.equal(getEmoteRetryDelayMs(0), 2000);
  assert.equal(getEmoteRetryDelayMs(1), 5000);
  assert.equal(getEmoteRetryDelayMs(99), 45000);
});

test('formatEmoteReloadStatusMessage formats global, channel, partial, and failure messages', () => {
  assert.deepEqual(
    formatEmoteReloadStatusMessage({ ok: true, live: true, globalCount: 134 }),
    {
      ok: true,
      message: 'Reloaded 134 global emotes (BTTV · 7TV · FFZ).',
    }
  );

  assert.deepEqual(
    formatEmoteReloadStatusMessage(
      { ok: true, live: true, partial: true, globalCount: 75, channelCount: 420, channelLogin: 'xqc' },
      'xQc'
    ),
    {
      ok: true,
      message: 'Reloaded 75 global + 420 xQc emotes (BTTV · 7TV · FFZ) (some providers responded slowly).',
    }
  );

  assert.equal(
    formatEmoteReloadStatusMessage({ ok: true, live: false, source: 'bundled-fallback' }).ok,
    false
  );
});
