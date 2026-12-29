import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatElapsedUptime,
  parseStreamStartedAtMs,
  resolveStreamUptimeLabel,
} from './streamUptime.ts';

test('formatElapsedUptime formats seconds, minutes, hours, and long marathons as H:MM:SS', () => {
  assert.equal(formatElapsedUptime(0), '0:00:00');
  assert.equal(formatElapsedUptime(65), '0:01:05');
  assert.equal(formatElapsedUptime(3661), '1:01:01');
  assert.equal(formatElapsedUptime(14 * 3600 + 9 * 60 + 50), '14:09:50');
  assert.equal(formatElapsedUptime(-5), '0:00:00');
});

test('parseStreamStartedAtMs validates ISO timestamps cleanly', () => {
  const iso = '2026-12-29T08:00:00.000Z';
  assert.equal(parseStreamStartedAtMs(iso), Date.parse(iso));
  assert.equal(parseStreamStartedAtMs(''), null);
  assert.equal(parseStreamStartedAtMs('not-a-date'), null);
  assert.equal(parseStreamStartedAtMs(null), null);
});

test('resolveStreamUptimeLabel prefers startedAt and falls back to clock uptime strings only', () => {
  const now = Date.parse('2026-12-29T10:30:15.000Z');
  assert.equal(
    resolveStreamUptimeLabel(
      { startedAt: '2026-12-29T08:00:00.000Z', uptime: 'LIVE' },
      now
    ),
    '2:30:15'
  );
  // Tolerates minor client/server clock skew
  assert.equal(
    resolveStreamUptimeLabel(
      { startedAt: '2026-12-29T10:30:25.000Z', uptime: 'LIVE' },
      now
    ),
    '0:00:00'
  );
  // Falls back to preformatted clock string when startedAt is absent
  assert.equal(resolveStreamUptimeLabel({ uptime: '04:18:22' }, now), '04:18:22');
  // Suppresses generic LIVE / OFFLINE labels so UI does not duplicate LIVE
  assert.equal(resolveStreamUptimeLabel({ uptime: 'LIVE' }, now), null);
  assert.equal(resolveStreamUptimeLabel({ uptime: 'OFFLINE' }, now), null);
  assert.equal(resolveStreamUptimeLabel({}, now), null);
});
