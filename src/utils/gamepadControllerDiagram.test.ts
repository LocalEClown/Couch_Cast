import assert from 'node:assert/strict';
import test from 'node:test';
import { getDefaultGamepadBindings } from './gamepadBindings.ts';
import {
  buildControllerDiagramCallouts,
  formatLivePressedSummary,
} from './gamepadControllerDiagram.ts';

test('buildControllerDiagramCallouts maps bound actions, live presses, and profile labels cleanly', () => {
  const bindings = getDefaultGamepadBindings();
  const callouts = buildControllerDiagramCallouts({
    bindings,
    profile: 'linux-hid',
    liveInput: {
      pressedButtonIndices: [3, 4], // Y and LB
      dpad: { up: true, down: false, left: false, right: false },
      leftStick: { x: 0, y: 0 },
      rightStick: { x: 0, y: 0 },
      triggers: { lt: 0, rt: 0 },
    },
    highlightedAction: null,
    capturingAction: null,
  });

  assert.equal(callouts.length, 14);

  const yCallout = callouts.find((c) => c.id === 'y');
  assert.ok(yCallout);
  assert.equal(yCallout.boundAction, 'actionY');
  assert.equal(yCallout.isPressed, true);
  assert.equal(yCallout.hardwareLabel, 'Y Button');

  const lbCallout = callouts.find((c) => c.id === 'lb');
  assert.ok(lbCallout);
  assert.equal(lbCallout.boundAction, 'bumperLeft');
  assert.equal(lbCallout.isPressed, true);
  assert.equal(lbCallout.actionLabel, 'Previous Tab');

  const calloutsWithBumperSwitch = buildControllerDiagramCallouts({
    bindings: { ...bindings, bumperSwitchFollowedLive: true },
    profile: 'linux-hid',
    liveInput: null,
    highlightedAction: null,
    capturingAction: null,
  });
  assert.equal(
    calloutsWithBumperSwitch.find((c) => c.id === 'lb')?.actionLabel,
    'Prev Tab / Followed'
  );
  assert.equal(
    calloutsWithBumperSwitch.find((c) => c.id === 'rb')?.actionLabel,
    'Next Tab / Followed'
  );

  const dpadCallout = callouts.find((c) => c.id === 'dpad');
  assert.ok(dpadCallout);
  assert.equal(dpadCallout.isPressed, true);

  const aCallout = callouts.find((c) => c.id === 'a');
  assert.ok(aCallout);
  assert.equal(aCallout.boundAction, 'confirm');
  assert.equal(aCallout.isPressed, false);

  const summary = formatLivePressedSummary(callouts);
  assert.ok(summary?.includes('Y Button'));
  assert.ok(summary?.includes('LB Bumper'));
  assert.ok(summary?.includes('D-Pad'));
});

test('buildControllerDiagramCallouts adapts hardware labels for PlayStation and Nintendo layouts', () => {
  const bindings = getDefaultGamepadBindings();
  const psCallouts = buildControllerDiagramCallouts({
    bindings,
    profile: 'playstation-raw',
    liveInput: null,
    highlightedAction: 'confirm',
    capturingAction: null,
  });
  const cross = psCallouts.find((c) => c.id === 'a');
  assert.equal(cross?.hardwareLabel, 'Cross');
  assert.equal(cross?.isHighlighted, true);

  const nintendoCallouts = buildControllerDiagramCallouts({
    bindings,
    profile: 'nintendo-raw',
    liveInput: null,
    highlightedAction: null,
    capturingAction: null,
  });
  const plus = nintendoCallouts.find((c) => c.id === 'menu');
  assert.equal(plus?.hardwareLabel, 'Plus (+)');
});
