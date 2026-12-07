import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeHatSwitchAxis,
  extractAggregatedGamepadState,
} from './gamepadInput.ts';

describe('gamepadInput', () => {
  it('reads standard W3C D-Pad buttons (pressed and analog value > 0.5)', () => {
    const seen = new Map<number, Set<number>>();
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    buttons[12] = { pressed: true, value: 1 };
    buttons[15] = { pressed: false, value: 0.9 };

    const state = extractAggregatedGamepadState(
      [{ index: 0, id: 'Xbox Controller', mapping: 'standard', axes: [0, 0, 0, 0], buttons }],
      seen
    );

    assert.equal(state.directions.ArrowUp, true);
    assert.equal(state.directions.ArrowRight, true);
    assert.equal(state.directions.ArrowDown, false);
    assert.equal(state.directions.ArrowLeft, false);
  });

  it('supports non-standard Linux evdev D-Pad axes[6]/axes[7] once centered without trigger false-positives', () => {
    const seen = new Map<number, Set<number>>();

    // Initial resting frame: sticks & hat axes at 0, triggers resting at -1.0 (not centered)
    const restState = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Generic X-Box pad',
          mapping: '',
          axes: [0, 0, -1, 0, 0, -1, 0, 0],
          buttons: [],
        },
      ],
      seen
    );
    assert.equal(restState.directions.ArrowLeft, false);
    assert.equal(restState.directions.ArrowUp, false);

    // Press D-Pad Left (-1 on axes[6]) and Down (+1 on axes[7])
    const pressedState = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Generic X-Box pad',
          mapping: '',
          axes: [0, 0, -1, 0, 0, -1, -1, 1],
          buttons: [],
        },
      ],
      seen
    );
    assert.equal(pressedState.directions.ArrowLeft, true);
    assert.equal(pressedState.directions.ArrowDown, true);
    assert.equal(pressedState.directions.ArrowRight, false);
    assert.equal(pressedState.directions.ArrowUp, false);
  });

  it('decodes HID 8-way hat switch on axes[9] accurately and treats neutral values as idle', () => {
    assert.deepEqual(decodeHatSwitchAxis(3.2857), {
      up: false,
      down: false,
      left: false,
      right: false,
    });
    assert.deepEqual(decodeHatSwitchAxis(0), {
      up: false,
      down: false,
      left: false,
      right: false,
    });
    assert.deepEqual(decodeHatSwitchAxis(-1.0), {
      up: true,
      down: false,
      left: false,
      right: false,
    });
    assert.deepEqual(decodeHatSwitchAxis(-3 / 7), {
      up: false,
      down: false,
      left: false,
      right: true,
    });
    assert.deepEqual(decodeHatSwitchAxis(1 / 7), {
      up: false,
      down: true,
      left: false,
      right: false,
    });
    assert.deepEqual(decodeHatSwitchAxis(5 / 7), {
      up: false,
      down: false,
      left: true,
      right: false,
    });
  });

  it('aggregates multiple controller slots without an idle slot clearing an active D-Pad', () => {
    const seen = new Map<number, Set<number>>();
    const activeButtons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    activeButtons[13] = { pressed: true, value: 1 };

    const state = extractAggregatedGamepadState(
      [
        { index: 0, id: 'Active Pad', mapping: 'standard', axes: [0, 0, 0, 0], buttons: activeButtons },
        { index: 1, id: 'Idle Phantom Pad', mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] },
      ],
      seen
    );

    assert.equal(state.directions.ArrowDown, true);
  });
});
