import assert from 'node:assert/strict';
import test from 'node:test';
import { playlistHasStitchedAd, stripTwitchAdSlateSegments } from './twitchHlsFilter.ts';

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
