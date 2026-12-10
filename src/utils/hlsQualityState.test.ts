import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideHlsFatalRecovery,
  evaluateBufferQualityShift,
  formatHlsLevelLabel,
  getHighestVideoQualityRank,
  getVisualQualityRank,
} from './hlsQualityState.ts';

test('formatHlsLevelLabel formats Twitch-style resolution labels', () => {
  assert.equal(formatHlsLevelLabel({ height: 1080, frameRate: 60 }), '1080p60');
  assert.equal(formatHlsLevelLabel({ height: 1080, frameRate: 30 }), '1080p30');
  assert.equal(formatHlsLevelLabel({ height: 720, frameRate: 60 }), '720p60');
  assert.equal(formatHlsLevelLabel({ height: 720, frameRate: 30 }), '720p');
  assert.equal(formatHlsLevelLabel({ height: 480, frameRate: 30 }), '480p');
  assert.equal(formatHlsLevelLabel({ height: 360 }), '360p');
  assert.equal(formatHlsLevelLabel({ height: 0 }), '');
});

test('evaluateBufferQualityShift detects lowered and raised quality in Auto mode', () => {
  const levels = [
    { height: 360, frameRate: 30, bitrate: 600_000 },
    { height: 480, frameRate: 30, bitrate: 1_400_000 },
    { height: 720, frameRate: 60, bitrate: 3_500_000 },
    { height: 1080, frameRate: 60, bitrate: 6_500_000 },
  ];
  const maxRank = getHighestVideoQualityRank(levels);

  // Initial lock-in at peak 1080p60 shows no shift indicator
  const init = evaluateBufferQualityShift({
    isAutoMode: true,
    isManualSwitch: false,
    previousRank: null,
    nextLevel: levels[3],
    maxLevelRank: maxRank,
    currentShift: null,
  });
  assert.equal(init.nextShift, null);
  assert.equal(init.nextRank, getVisualQualityRank(levels[3]));

  // Buffer lowers to 720p60 -> lowered indicator
  const drop = evaluateBufferQualityShift({
    isAutoMode: true,
    isManualSwitch: false,
    previousRank: init.nextRank,
    nextLevel: levels[2],
    maxLevelRank: maxRank,
    currentShift: init.nextShift,
  });
  assert.deepEqual(drop.nextShift, {
    direction: 'lowered',
    label: '720p60',
    belowPeak: true,
  });

  // Buffer recovers back to 1080p60 -> raised indicator (not belowPeak)
  const recover = evaluateBufferQualityShift({
    isAutoMode: true,
    isManualSwitch: false,
    previousRank: drop.nextRank,
    nextLevel: levels[3],
    maxLevelRank: maxRank,
    currentShift: drop.nextShift,
  });
  assert.deepEqual(recover.nextShift, {
    direction: 'raised',
    label: '1080p60',
    belowPeak: false,
  });
});

test('evaluateBufferQualityShift flags partial recovery as raised while still belowPeak', () => {
  const maxRank = getVisualQualityRank({ height: 1080, frameRate: 60 });
  const r480 = getVisualQualityRank({ height: 480, frameRate: 30 });

  const partialUp = evaluateBufferQualityShift({
    isAutoMode: true,
    isManualSwitch: false,
    previousRank: r480,
    nextLevel: { height: 720, frameRate: 60 },
    maxLevelRank: maxRank,
    currentShift: { direction: 'lowered', label: '480p', belowPeak: true },
  });
  assert.deepEqual(partialUp.nextShift, {
    direction: 'raised',
    label: '720p60',
    belowPeak: true,
  });
});

test('evaluateBufferQualityShift ignores shifts when resolution is locked or switched manually', () => {
  const maxRank = getVisualQualityRank({ height: 1080, frameRate: 60 });

  const locked = evaluateBufferQualityShift({
    isAutoMode: false,
    isManualSwitch: false,
    previousRank: maxRank,
    nextLevel: { height: 720, frameRate: 60 },
    maxLevelRank: maxRank,
    currentShift: { direction: 'lowered', label: '480p', belowPeak: true },
  });
  assert.equal(locked.nextShift, null);

  const manual = evaluateBufferQualityShift({
    isAutoMode: true,
    isManualSwitch: true,
    previousRank: maxRank,
    nextLevel: { height: 480, frameRate: 30 },
    maxLevelRank: maxRank,
    currentShift: { direction: 'lowered', label: '720p60', belowPeak: true },
  });
  assert.equal(manual.nextShift, null);
});

test('evaluateBufferQualityShift does not trigger noise for same-tier bitrate variants', () => {
  const maxRank = getVisualQualityRank({ height: 1080, frameRate: 60, bitrate: 6_800_000 });
  const res = evaluateBufferQualityShift({
    isAutoMode: true,
    isManualSwitch: false,
    previousRank: maxRank,
    nextLevel: { height: 1080, frameRate: 60, bitrate: 6_000_000 },
    maxLevelRank: maxRank,
    currentShift: null,
  });
  assert.equal(res.nextShift, null);
});

test('decideHlsFatalRecovery escalates media and network errors before failing', () => {
  assert.equal(
    decideHlsFatalRecovery({ errorType: 'media', mediaAttempts: 0, networkAttempts: 0, autoReconnects: 0 }),
    'recover-media'
  );
  assert.equal(
    decideHlsFatalRecovery({ errorType: 'media', mediaAttempts: 1, networkAttempts: 0, autoReconnects: 0 }),
    'swap-audio-and-recover'
  );
  assert.equal(
    decideHlsFatalRecovery({ errorType: 'media', mediaAttempts: 2, networkAttempts: 0, autoReconnects: 0 }),
    'refresh-manifest'
  );
  assert.equal(
    decideHlsFatalRecovery({ errorType: 'media', mediaAttempts: 2, networkAttempts: 0, autoReconnects: 3 }),
    'fail'
  );

  assert.equal(
    decideHlsFatalRecovery({ errorType: 'network', mediaAttempts: 0, networkAttempts: 0, autoReconnects: 0 }),
    'restart-load'
  );
  assert.equal(
    decideHlsFatalRecovery({ errorType: 'network', mediaAttempts: 0, networkAttempts: 1, autoReconnects: 1 }),
    'refresh-manifest'
  );
  assert.equal(
    decideHlsFatalRecovery({ errorType: 'network', mediaAttempts: 0, networkAttempts: 1, autoReconnects: 3 }),
    'fail'
  );
});
