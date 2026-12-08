import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignGamepadBinding,
  formatGamepadButtonLabel,
  getDefaultGamepadBindings,
  sanitizeGamepadBindings,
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
  });

  assert.equal(clean.buttons.bumperLeft, 6);
  assert.equal(clean.buttons.bumperRight, 7);
  assert.equal(clean.buttons.playPause, 10);
  assert.equal(clean.buttons.actionX, null);
  assert.equal(clean.buttons.confirm, 0);
  assert.equal(clean.buttons.back, 1);
  assert.equal(clean.enableRightStickScroll, false);
  assert.equal(clean.mappingProfile, 'linux-hid');

  const fallback = sanitizeGamepadBindings({ mappingProfile: 'bogus-layout' });
  assert.equal(fallback.mappingProfile, 'auto');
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
