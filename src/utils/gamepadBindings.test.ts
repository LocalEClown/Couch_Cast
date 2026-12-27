import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyVolumeStep,
  assignGamepadBinding,
  formatGamepadButtonLabel,
  formatKeyPromptVisual,
  getDefaultGamepadBindings,
  resolveKeyboardVolumeDirection,
  sanitizeGamepadBindings,
  selectNextBumperChannel,
} from './gamepadBindings.ts';

test('sanitizeGamepadBindings validates valid indices, mappingProfile, preserves nulls, and rejects garbage', () => {
  const clean = sanitizeGamepadBindings({
    buttons: {
      bumperLeft: 6,
      bumperRight: 7,
      playPause: 10,
      actionX: null,
      confirm: 999,
      back: 'invalid',
    },
    enableRightStickScroll: false,
    mappingProfile: 'linux-hid',
    showKeyPrompts: false,
    keyPromptStyle: 'playstation',
    keyPromptColored: false,
  });

  assert.equal(clean.buttons.bumperLeft, 6);
  assert.equal(clean.buttons.bumperRight, 7);
  assert.equal(clean.buttons.playPause, 10);
  assert.equal(clean.buttons.actionX, null);
  assert.equal(clean.buttons.confirm, 0);
  assert.equal(clean.buttons.back, 1);
  assert.equal(clean.enableRightStickScroll, false);
  assert.equal(clean.mappingProfile, 'linux-hid');
  assert.equal(clean.showKeyPrompts, false);
  assert.equal(clean.keyPromptStyle, 'playstation');
  assert.equal(clean.keyPromptColored, false);

  const fallback = sanitizeGamepadBindings({ mappingProfile: 'bogus-layout' });
  assert.equal(fallback.mappingProfile, 'auto');
  assert.equal(fallback.showKeyPrompts, true);
  assert.equal(fallback.keyPromptStyle, 'xbox');
  assert.equal(fallback.keyPromptColored, true);
  assert.equal(fallback.buttons.menu, 8);
  assert.equal(fallback.buttons.playPause, 9);
  assert.equal(fallback.buttons.volumeDown, 6);
  assert.equal(fallback.buttons.volumeUp, 7);
});

test('assignGamepadBinding deduplicates conflicting button assignments cleanly', () => {
  const defaults = getDefaultGamepadBindings();
  assert.equal(defaults.mappingProfile, 'auto');
  const updated = assignGamepadBinding(defaults, 'playPause', 4);
  assert.equal(updated.buttons.playPause, 4);
  assert.equal(updated.buttons.bumperLeft, null);
  assert.equal(formatGamepadButtonLabel(4), 'LB / L1');
  assert.equal(formatGamepadButtonLabel(null), 'Unassigned');
});

test('formatKeyPromptVisual formats universal, xbox, playstation, and switch prompts with colored and monochrome options', () => {
  const xboxY = formatKeyPromptVisual(3, 'xbox', true);
  assert.equal(xboxY?.label, 'Y');
  assert.equal(xboxY?.shape, 'circle');
  assert.ok(xboxY?.colorClass.includes('amber'));

  const psTriangle = formatKeyPromptVisual(3, 'playstation', true);
  assert.equal(psTriangle?.label, '△');

  const switchX = formatKeyPromptVisual(3, 'switch', true);
  assert.equal(switchX?.label, 'X');

  const universalNorth = formatKeyPromptVisual(3, 'universal', false);
  assert.equal(universalNorth?.label, '▲');
  assert.ok(universalNorth?.colorClass.includes('border-white/30'));
});

test('applyVolumeStep raises and lowers volume by configured step and unmutes when raising from mute', () => {
  const up = applyVolumeStep(50, false, 1, 10);
  assert.equal(up.volume, 60);
  assert.equal(up.isMuted, false);

  const downToZero = applyVolumeStep(5, false, -1, 10);
  assert.equal(downToZero.volume, 0);
  assert.equal(downToZero.isMuted, true);

  const unmuteUp = applyVolumeStep(40, true, 1, 5);
  assert.equal(unmuteUp.volume, 5);
  assert.equal(unmuteUp.isMuted, false);
});

test('bumperSwitchFollowedLive defaults to false and sanitizes cleanly', () => {
  const defaults = getDefaultGamepadBindings();
  assert.equal(defaults.bumperSwitchFollowedLive, false);

  const enabled = sanitizeGamepadBindings({ bumperSwitchFollowedLive: true });
  assert.equal(enabled.bumperSwitchFollowedLive, true);

  const invalid = sanitizeGamepadBindings({ bumperSwitchFollowedLive: 'yes' });
  assert.equal(invalid.bumperSwitchFollowedLive, false);
});

test('selectNextBumperChannel disables switching when off and cycles strictly among live followed channels when on', () => {
  const followed = [
    { login: 'alpha', isLive: true },
    { login: 'offline_friend', isLive: false },
    { login: 'beta', isLive: true },
    { login: 'gamma', isLive: true },
  ];

  // Disabled (default): never switches
  assert.equal(
    selectNextBumperChannel({
      enabled: false,
      currentLogin: 'alpha',
      followedChannels: followed,
      delta: 1,
    }),
    null
  );

  // Enabled: cycles forward & backward strictly through live followed channels (skips offline_friend)
  assert.equal(
    selectNextBumperChannel({
      enabled: true,
      currentLogin: 'alpha',
      followedChannels: followed,
      delta: 1,
    })?.login,
    'beta'
  );
  assert.equal(
    selectNextBumperChannel({
      enabled: true,
      currentLogin: 'alpha',
      followedChannels: followed,
      delta: -1,
    })?.login,
    'gamma'
  );

  // Currently watching an unfollowed stream: jumps to first/last live followed stream
  assert.equal(
    selectNextBumperChannel({
      enabled: true,
      currentLogin: 'unfollowed_streamer',
      followedChannels: followed,
      delta: 1,
    })?.login,
    'alpha'
  );
  assert.equal(
    selectNextBumperChannel({
      enabled: true,
      currentLogin: 'unfollowed_streamer',
      followedChannels: followed,
      delta: -1,
    })?.login,
    'gamma'
  );

  // Only one live followed channel and already watching it -> returns null
  assert.equal(
    selectNextBumperChannel({
      enabled: true,
      currentLogin: 'alpha',
      followedChannels: [
        { login: 'alpha', isLive: true },
        { login: 'offline_friend', isLive: false },
      ],
      delta: 1,
    }),
    null
  );
});

test('resolveKeyboardVolumeDirection matches only Ctrl+ArrowUp and Ctrl+ArrowDown', () => {
  assert.equal(
    resolveKeyboardVolumeDirection({ key: 'ArrowUp', ctrlKey: true, altKey: false, metaKey: false }),
    1
  );
  assert.equal(
    resolveKeyboardVolumeDirection({ key: 'ArrowDown', ctrlKey: true, altKey: false, metaKey: false }),
    -1
  );
  assert.equal(
    resolveKeyboardVolumeDirection({ key: 'ArrowUp', ctrlKey: false, altKey: false, metaKey: false }),
    null
  );
  assert.equal(
    resolveKeyboardVolumeDirection({ key: 'ArrowDown', ctrlKey: true, altKey: true, metaKey: false }),
    null
  );
  assert.equal(
    resolveKeyboardVolumeDirection({ key: 'ArrowLeft', ctrlKey: true, altKey: false, metaKey: false }),
    null
  );
});
