import assert from 'node:assert/strict';
import test from 'node:test';
import type { StreamChannel } from '../types/twitch.ts';
import {
  buildResumeStreamChannel,
  consumeUpdateResumeStream,
  createUpdateResumeStream,
  sanitizeUpdateResumeStream,
  UPDATE_RESUME_MAX_AGE_MS,
} from './updateResumeStream.ts';

function makeChannel(overrides: Partial<StreamChannel> = {}): StreamChannel {
  return {
    id: 'ch-1',
    login: 'NightRunner',
    displayName: 'NightRunner',
    title: 'Speedrun Practice',
    category: 'Retro',
    viewers: 1420,
    resolution: '1080p60',
    fps: 60,
    bitrateKbps: 6000,
    thumbnail: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_nightrunner-640x360.jpg',
    avatarUrl: 'https://static-cdn.jtvnw.net/jtv_user_pictures/nightrunner.png',
    uptime: 'LIVE',
    accentColor: '#7C5CFF',
    bttvCount: 10,
    sampleChat: [],
    isLive: true,
    ...overrides,
  };
}

test('createUpdateResumeStream captures live stream metadata and normalizes login', () => {
  const savedAt = 1_700_000_000_000;
  const result = createUpdateResumeStream(makeChannel(), null, savedAt);
  assert.ok(result);
  assert.equal(result.login, 'nightrunner');
  assert.equal(result.displayName, 'NightRunner');
  assert.equal(result.title, 'Speedrun Practice');
  assert.equal(result.category, 'Retro');
  assert.equal(result.viewers, 1420);
  assert.equal(result.accentColor, '#7C5CFF');
  assert.equal(result.vod, undefined);
  assert.equal(result.savedAt, savedAt);
});

test('createUpdateResumeStream preserves valid VOD metadata', () => {
  const savedAt = 1_700_000_000_000;
  const result = createUpdateResumeStream(
    makeChannel(),
    {
      id: '987654321',
      title: 'Grand Finals Replay',
      lengthSeconds: 7200,
      duration: '2h 0m',
      viewCount: 5500,
      publishedAt: '2026-12-01T00:00:00Z',
      thumbnailUrl: 'https://static-cdn.jtvnw.net/cf_vods/thumb.jpg',
      gameName: 'Chess',
    },
    savedAt
  );
  assert.ok(result?.vod);
  assert.equal(result.vod?.id, '987654321');
  assert.equal(result.vod?.title, 'Grand Finals Replay');
  assert.equal(result.vod?.gameName, 'Chess');
});

test('sanitizeUpdateResumeStream rejects invalid logins, unsafe URLs, and expired records', () => {
  const now = 1_700_000_000_000;
  assert.equal(sanitizeUpdateResumeStream({ login: '../bad', savedAt: now }, now), null);
  assert.equal(sanitizeUpdateResumeStream({ login: '', savedAt: now }, now), null);
  assert.equal(
    sanitizeUpdateResumeStream(
      { login: 'validuser', savedAt: now - UPDATE_RESUME_MAX_AGE_MS - 1 },
      now
    ),
    null
  );

  const sanitized = sanitizeUpdateResumeStream(
    {
      login: 'ValidUser',
      displayName: 'ValidUser',
      avatarUrl: 'javascript:alert(1)',
      thumbnail: 'data:text/html,<script>',
      accentColor: 'red',
      savedAt: now - 1000,
    },
    now
  );
  assert.ok(sanitized);
  assert.equal(sanitized.login, 'validuser');
  assert.equal(sanitized.avatarUrl, undefined);
  assert.equal(sanitized.thumbnail, undefined);
  assert.equal(sanitized.accentColor, undefined);
});

test('buildResumeStreamChannel overlays saved fields onto fallback channel', () => {
  const resume = createUpdateResumeStream(makeChannel(), null, 1_700_000_000_000);
  assert.ok(resume);
  const channel = buildResumeStreamChannel(resume, (login) =>
    makeChannel({ login, displayName: login, title: 'Fallback', category: 'Live', viewers: 0 })
  );
  assert.equal(channel.login, 'nightrunner');
  assert.equal(channel.displayName, 'NightRunner');
  assert.equal(channel.title, 'Speedrun Practice');
  assert.equal(channel.category, 'Retro');
  assert.equal(channel.viewers, 1420);
  assert.equal(channel.isLive, true);
});

test('consumeUpdateResumeStream returns null cleanly in non-DOM Node environment', () => {
  assert.equal(consumeUpdateResumeStream(), null);
});
