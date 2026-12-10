import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCouchCastWatchUri,
  computeNewlyLiveTransitions,
  extractWatchLoginFromArgv,
  parseCouchCastWatchTarget,
  resolveMonitoredPinnedLogins,
  sanitizeLiveAlertsSettings,
  toggleLiveAlertMutedLogin,
} from './liveAlertsConfig.ts';

test('parseCouchCastWatchTarget accepts valid deep links and CLI flags and rejects unsafe payloads', () => {
  assert.equal(parseCouchCastWatchTarget('couchcast://watch/ESL_CS'), 'esl_cs');
  assert.equal(parseCouchCastWatchTarget('couchcast://monstercat'), 'monstercat');
  assert.equal(parseCouchCastWatchTarget('--watch=LocalEClown'), 'localeclown');
  assert.equal(parseCouchCastWatchTarget('--channel=shroud'), 'shroud');

  assert.equal(parseCouchCastWatchTarget('couchcast://watch/../../etc/passwd'), null);
  assert.equal(parseCouchCastWatchTarget('couchcast://watch/foo;rm -rf /'), null);
  assert.equal(parseCouchCastWatchTarget('javascript:alert(1)'), null);
  assert.equal(parseCouchCastWatchTarget('https://twitch.tv/shroud'), null);
  assert.equal(parseCouchCastWatchTarget(''), null);
});

test('extractWatchLoginFromArgv extracts watch login from split and combined arguments', () => {
  assert.equal(
    extractWatchLoginFromArgv(['electron', 'app', 'couchcast://watch/Monstercat']),
    'monstercat'
  );
  assert.equal(
    extractWatchLoginFromArgv(['electron', '--watch', 'esl_cs']),
    'esl_cs'
  );
  assert.equal(
    extractWatchLoginFromArgv(['electron', '--watch=localeclown']),
    'localeclown'
  );
  assert.equal(extractWatchLoginFromArgv(['electron', '--fullscreen']), null);
});

test('buildCouchCastWatchUri builds normalized URI or returns null for invalid logins', () => {
  assert.equal(buildCouchCastWatchUri('ESL_CS'), 'couchcast://watch/esl_cs');
  assert.equal(buildCouchCastWatchUri('bad name!'), null);
});

test('resolveMonitoredPinnedLogins respects enabled switch and per-streamer mute list', () => {
  const base = sanitizeLiveAlertsSettings({
    enabled: true,
    mutedLogins: ['monstercat'],
    doNotDisturb: false,
    pauseDuringFullscreenGame: true,
    notificationDurationSec: 12,
  });

  assert.deepEqual(
    resolveMonitoredPinnedLogins(['esl_cs', 'monstercat', 'localeclown'], base),
    ['esl_cs', 'localeclown']
  );

  const disabled = { ...base, enabled: false };
  assert.deepEqual(resolveMonitoredPinnedLogins(['esl_cs', 'localeclown'], disabled), []);

  const unmuted = toggleLiveAlertMutedLogin(base, 'monstercat');
  assert.deepEqual(
    resolveMonitoredPinnedLogins(['esl_cs', 'monstercat'], unmuted),
    ['esl_cs', 'monstercat']
  );
});

test('computeNewlyLiveTransitions skips startup already-live, avoids repeats, and alerts on offline->live', () => {
  const watched = ['alpha', 'beta', 'gamma'];

  // Startup: alpha is already live -> quietly recorded, zero alerts
  const boot = computeNewlyLiveTransitions({
    watchedLogins: watched,
    previousLiveSet: new Set(),
    currentLiveSet: new Set(['alpha']),
    isInitialSync: true,
  });
  assert.deepEqual(boot.newlyLive, []);
  assert.deepEqual([...boot.nextLiveSet], ['alpha']);

  // Minute 2: alpha stays live, beta goes live -> alert ONLY beta
  const tick2 = computeNewlyLiveTransitions({
    watchedLogins: watched,
    previousLiveSet: boot.nextLiveSet,
    currentLiveSet: new Set(['alpha', 'beta']),
    isInitialSync: false,
  });
  assert.deepEqual(tick2.newlyLive, ['beta']);
  assert.deepEqual([...tick2.nextLiveSet].sort(), ['alpha', 'beta']);

  // Minute 3: alpha goes offline, beta stays live -> zero alerts
  const tick3 = computeNewlyLiveTransitions({
    watchedLogins: watched,
    previousLiveSet: tick2.nextLiveSet,
    currentLiveSet: new Set(['beta']),
    isInitialSync: false,
  });
  assert.deepEqual(tick3.newlyLive, []);
  assert.deepEqual([...tick3.nextLiveSet], ['beta']);

  // Minute 4: alpha comes back live -> alert alpha again!
  const tick4 = computeNewlyLiveTransitions({
    watchedLogins: watched,
    previousLiveSet: tick3.nextLiveSet,
    currentLiveSet: new Set(['alpha', 'beta']),
    isInitialSync: false,
  });
  assert.deepEqual(tick4.newlyLive, ['alpha']);
});
