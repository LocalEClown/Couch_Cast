import assert from 'node:assert/strict';
import test from 'node:test';
import {
  optimizeTwitchLowLatencyPlaylist,
  playlistHasStitchedAd,
  stripTwitchAdSlateSegments,
} from './twitchHlsFilter.ts';

test('playlistHasStitchedAd detects stitched ad markers and ignores clean live playlists', () => {
  const clean = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:2',
    '#EXT-X-MEDIA-SEQUENCE:100',
    '#EXTINF:2.000,live',
    'https://video-weaver.jfk04.hls.ttvnw.net/v1/segment/live1.ts',
  ].join('\n');

  assert.equal(playlistHasStitchedAd(clean), false);
  assert.equal(stripTwitchAdSlateSegments(clean), clean);

  const withAd = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:2',
    '#EXT-X-MEDIA-SEQUENCE:100',
    '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",DURATION=15.0',
    '#EXTINF:2.000,Amazon|1234',
    'https://d2nvs31859zcd8.cloudfront.net/ad/seg1.ts',
    '#EXTINF:2.000,live',
    'https://video-weaver.jfk04.hls.ttvnw.net/v1/segment/live2.ts',
  ].join('\n');

  assert.equal(playlistHasStitchedAd(withAd), true);
});

test('stripTwitchAdSlateSegments removes preroll ad slate while preserving live segments', () => {
  const mixed = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:2',
    '#EXT-X-MEDIA-SEQUENCE:500',
    '#EXT-X-DATERANGE:ID="stitched-ad-99",CLASS="twitch-stitched-ad",DURATION=15.0',
    '#EXT-X-PROGRAM-DATE-TIME:2026-12-08T01:00:00.000Z',
    '#EXTINF:2.000,Amazon|999',
    'https://cdn.example.net/preroll1.ts',
    '#EXT-X-PROGRAM-DATE-TIME:2026-12-08T01:00:02.000Z',
    '#EXTINF:2.000,Amazon|999',
    'https://cdn.example.net/preroll2.ts',
    '#EXT-X-DISCONTINUITY',
    '#EXT-X-PROGRAM-DATE-TIME:2026-12-08T01:00:04.000Z',
    '#EXTINF:2.000,live',
    'https://video-weaver.hls.ttvnw.net/v1/segment/live1.ts',
    '#EXT-X-PROGRAM-DATE-TIME:2026-12-08T01:00:06.000Z',
    '#EXTINF:2.000,live',
    'https://video-weaver.hls.ttvnw.net/v1/segment/live2.ts',
  ].join('\n');

  const stripped = stripTwitchAdSlateSegments(mixed);
  assert.equal(stripped.includes('preroll1.ts'), false);
  assert.equal(stripped.includes('preroll2.ts'), false);
  assert.equal(stripped.includes('twitch-stitched-ad'), false);
  assert.equal(stripped.includes('live1.ts'), true);
  assert.equal(stripped.includes('live2.ts'), true);
});

test('stripTwitchAdSlateSegments keeps original playlist if all segments are ad-only', () => {
  const adOnly = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:2',
    '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",DURATION=15.0',
    '#EXTINF:2.000,Amazon|123',
    'https://cdn.example.net/ad1.ts',
  ].join('\n');

  assert.equal(stripTwitchAdSlateSegments(adOnly), adOnly);
});

test('optimizeTwitchLowLatencyPlaylist lowers inflated TARGETDURATION and strips unfinished prefetch tags', () => {
  const liveVariant = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:6',
    '#EXT-X-MEDIA-SEQUENCE:14125',
    '#EXT-X-PROGRAM-DATE-TIME:2026-12-08T02:54:02.584Z',
    '#EXTINF:2.000,live',
    'https://cdn.hls.ttvnw.net/v1/segment/seg14125.ts',
    '#EXT-X-PROGRAM-DATE-TIME:2026-12-08T02:54:04.584Z',
    '#EXTINF:2.000,live',
    'https://cdn.hls.ttvnw.net/v1/segment/seg14126.ts',
    '#EXT-X-TWITCH-PREFETCH:https://cdn.hls.ttvnw.net/v1/segment/prefetch0.ts',
    '#EXT-X-TWITCH-PREFETCH:https://cdn.hls.ttvnw.net/v1/segment/prefetch1.ts',
  ].join('\n');

  const optimized = optimizeTwitchLowLatencyPlaylist(liveVariant);
  assert.equal(optimized.includes('#EXT-X-TARGETDURATION:2'), true);
  assert.equal(optimized.includes('#EXT-X-TARGETDURATION:6'), false);
  assert.equal(optimized.includes('#EXT-X-TWITCH-PREFETCH:'), false);
  assert.equal(optimized.includes('https://cdn.hls.ttvnw.net/v1/segment/prefetch0.ts'), false);
  assert.equal(optimized.includes('https://cdn.hls.ttvnw.net/v1/segment/prefetch1.ts'), false);
  assert.equal(optimized.includes('https://cdn.hls.ttvnw.net/v1/segment/seg14125.ts'), true);
  assert.equal(optimized.includes('https://cdn.hls.ttvnw.net/v1/segment/seg14126.ts'), true);
});

test('optimizeTwitchLowLatencyPlaylist respects RFC 8216 max segment duration and skips ad/VOD playlists', () => {
  const longerSegs = [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:6',
    '#EXTINF:3.500,live',
    'https://cdn.hls.ttvnw.net/v1/segment/seg1.ts',
  ].join('\n');
  const out = optimizeTwitchLowLatencyPlaylist(longerSegs);
  assert.equal(out.includes('#EXT-X-TARGETDURATION:4'), true);

  const adPlaylist = [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:6',
    '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"',
    '#EXTINF:2.000,Amazon|1',
    'https://cdn.example.net/ad.ts',
  ].join('\n');
  assert.equal(optimizeTwitchLowLatencyPlaylist(adPlaylist), adPlaylist);

  const vodPlaylist = [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:6',
    '#EXTINF:2.000,vod',
    'https://cdn.example.net/vod1.ts',
    '#EXT-X-ENDLIST',
  ].join('\n');
  assert.equal(optimizeTwitchLowLatencyPlaylist(vodPlaylist), vodPlaylist);
});
