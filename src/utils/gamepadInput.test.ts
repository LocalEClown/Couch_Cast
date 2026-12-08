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

  it('never causes infinite upward scroll when pressing and releasing analog triggers on Linux non-standard pads', () => {
    const calibration = {
      seenCenteredAxesByPad: new Map<number, Set<number>>(),
      observedAxesByPad: new Map<number, Set<number>>(),
      triggerAxesByPad: new Map<number, Set<number>>(),
    };

    // Frame 1: At rest on DualSense/8BitDo Linux HID where axes[3] & axes[4] are LT/RT resting at -1.0
    const rest1 = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c)',
          mapping: '',
          axes: [0, 0, 0, -1, -1, 0],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
        },
      ],
      calibration
    );
    assert.equal(rest1.scrollDeltaY, 0);

    // Frame 2: User half-presses triggers so axes[3] & axes[4] pass right through 0.0!
    const triggerButtons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    triggerButtons[6] = { pressed: true, value: 0.5 };
    triggerButtons[7] = { pressed: true, value: 0.5 };
    const halfPressed = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c)',
          mapping: '',
          axes: [0, 0, 0, 0.0, 0.0, 0],
          buttons: triggerButtons,
        },
      ],
      calibration
    );
    assert.equal(halfPressed.scrollDeltaY, 0);

    // Frame 3: User releases triggers -> axes[3] & axes[4] snap back to -1.0. Must stay 0 scroll!
    const released = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c)',
          mapping: '',
          axes: [0, 0, 0, -1, -1, 0],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
        },
      ],
      calibration
    );
    assert.equal(released.scrollDeltaY, 0);
  });

  it('respects custom controller keybinds and right-stick scroll toggle', () => {
    const seen = new Map<number, Set<number>>();
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    buttons[7] = { pressed: true, value: 1 };

    const state = extractAggregatedGamepadState(
      [{ index: 0, id: 'Xbox Controller', mapping: 'standard', axes: [0, 0, 0, -0.9], buttons }],
      seen,
      {
        buttons: {
          confirm: 0,
          back: 1,
          actionX: 2,
          actionY: 3,
          bumperLeft: 6,
          bumperRight: 7,
          menu: 9,
          playPause: null,
          toggleChatLayout: null,
          toggleQuality: null,
          scrollUp: null,
          scrollDown: null,
        },
        enableRightStickScroll: false,
      }
    );

    assert.equal(state.buttons.bumperRight, true);
    assert.equal(state.scrollDeltaY, 0);
    assert.deepEqual(state.pressedButtonIndices, [7]);
  });

  it('auto-detects and remaps Linux Bluetooth Xbox / 8BitDo HID controllers so X, Y, LB, RB, Menu, and L3/R3/Guide map accurately', () => {
    const makePad = (pressedRawIndices: number[]) => {
      const buttons = Array.from({ length: 16 }, (_, idx) => ({
        pressed: pressedRawIndices.includes(idx),
        value: pressedRawIndices.includes(idx) ? 1 : 0,
      }));
      return {
        index: 0,
        id: 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)',
        mapping: '',
        axes: [0, 0, 0, 0, -1, -1, 0, 0],
        buttons,
      };
    };

    // Physical X is raw index 3 -> must trigger actionX (normalized 2), NOT actionY!
    const xState = extractAggregatedGamepadState([makePad([3])], new Map());
    assert.equal(xState.activeProfile, 'linux-hid');
    assert.equal(xState.buttons.actionX, true);
    assert.equal(xState.buttons.actionY, false);
    assert.deepEqual(xState.pressedButtonIndices, [2]);

    // Physical Y is raw index 4 -> must trigger actionY (normalized 3), NOT bumperLeft!
    const yState = extractAggregatedGamepadState([makePad([4])], new Map());
    assert.equal(yState.buttons.actionY, true);
    assert.equal(yState.buttons.bumperLeft, false);
    assert.deepEqual(yState.pressedButtonIndices, [3]);

    // Physical LB is raw index 6, RB is raw index 7, Menu is raw index 11
    const shoulderMenuState = extractAggregatedGamepadState([makePad([6, 7, 11])], new Map());
    assert.equal(shoulderMenuState.buttons.bumperLeft, true);
    assert.equal(shoulderMenuState.buttons.bumperRight, true);
    assert.equal(shoulderMenuState.buttons.menu, true);

    // Raw buttons 12..15 (Guide, L3, R3, Share) MUST NOT trigger D-Pad directions!
    const stickClickState = extractAggregatedGamepadState([makePad([12, 13, 14, 15])], new Map());
    assert.equal(stickClickState.directions.ArrowUp, false);
    assert.equal(stickClickState.directions.ArrowDown, false);
    assert.equal(stickClickState.directions.ArrowLeft, false);
    assert.equal(stickClickState.directions.ArrowRight, false);
    assert.deepEqual(stickClickState.pressedButtonIndices, [10, 11, 16, 17]);
  });

  it('auto-detects Linux wired 11-button xpad and raw PlayStation layouts', () => {
    const xpadButtons = Array.from({ length: 11 }, () => ({ pressed: false, value: 0 }));
    xpadButtons[7] = { pressed: true, value: 1 }; // Start/Menu on 11-btn xpad
    const xpadState = extractAggregatedGamepadState(
      [{ index: 0, id: 'Microsoft X-Box 360 pad', mapping: '', axes: [0, 0, -1, 0, 0, -1, 0, 0], buttons: xpadButtons }],
      new Map()
    );
    assert.equal(xpadState.activeProfile, 'linux-xpad');
    assert.equal(xpadState.buttons.menu, true);

    const psButtons = Array.from({ length: 13 }, () => ({ pressed: false, value: 0 }));
    psButtons[2] = { pressed: true, value: 1 }; // Triangle on raw DualSense -> standard Y (3)
    const psState = extractAggregatedGamepadState(
      [{ index: 0, id: 'Sony Interactive Entertainment DualSense (054c:0ce6)', mapping: '', axes: [0, 0, 0, -1, -1, 0], buttons: psButtons }],
      new Map()
    );
    assert.equal(psState.activeProfile, 'playstation-raw');
    assert.equal(psState.buttons.actionY, true);
    assert.equal(psState.buttons.actionX, false);
  });

  it('reports liveInput stick coordinates, triggers, and D-Pad state separately for visual controller telemetry', () => {
    const seen = new Map<number, Set<number>>();
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    buttons[0] = { pressed: true, value: 1 };
    buttons[6] = { pressed: false, value: 0.45 };
    buttons[14] = { pressed: true, value: 1 }; // D-Pad Left

    const state = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Xbox Wireless Controller',
          mapping: 'standard',
          axes: [0.65, -0.4, -0.5, 0.8],
          buttons,
        },
      ],
      seen
    );

    assert.deepEqual(state.liveInput.leftStick, { x: 0.65, y: -0.4 });
    assert.deepEqual(state.liveInput.rightStick, { x: -0.5, y: 0.8 });
    assert.deepEqual(state.liveInput.dpad, { up: false, down: false, left: true, right: false });
    assert.equal(state.liveInput.triggers.lt, 0.45);
    assert.equal(state.liveInput.triggers.rt, 0);
    assert.deepEqual(state.liveInput.pressedButtonIndices, [0, 14]);
  });
});

