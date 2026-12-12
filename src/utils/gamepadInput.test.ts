import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeHatSwitchAxis,
  extractAggregatedGamepadState,
  shouldAcceptGamepadInput,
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

  it('respects custom controller keybinds (including volumeUp and volumeDown), volumeStepPercent, and right-stick scroll toggle', async () => {
    const { applyVolumeStep, sanitizeGamepadBindings } = await import('./gamepadBindings.ts');
    const seen = new Map<number, Set<number>>();
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    buttons[7] = { pressed: true, value: 1 };
    buttons[10] = { pressed: true, value: 1 };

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
          volumeUp: 10,
          volumeDown: 11,
          toggleChatLayout: null,
          toggleQuality: null,
          scrollUp: null,
          scrollDown: null,
        },
        enableRightStickScroll: false,
        volumeStepPercent: 10,
      }
    );

    assert.equal(state.buttons.bumperRight, true);
    assert.equal(state.buttons.volumeUp, true);
    assert.equal(state.buttons.volumeDown, false);
    assert.equal(state.scrollDeltaY, 0);
    assert.deepEqual(state.pressedButtonIndices, [7, 10]);

    assert.deepEqual(applyVolumeStep(80, false, 1, 1), { volume: 81, isMuted: false });
    assert.deepEqual(applyVolumeStep(80, false, -1, 5), { volume: 75, isMuted: false });
    assert.deepEqual(applyVolumeStep(80, false, 1, 10), { volume: 90, isMuted: false });
    assert.deepEqual(applyVolumeStep(80, false, -1, 20), { volume: 60, isMuted: false });
    assert.deepEqual(applyVolumeStep(80, true, 1, 10), { volume: 10, isMuted: false });
    assert.deepEqual(applyVolumeStep(5, false, -1, 10), { volume: 0, isMuted: true });

    const sanitized = sanitizeGamepadBindings({
      buttons: { volumeUp: 6, volumeDown: 7 },
      volumeStepPercent: 20,
    });
    assert.equal(sanitized.buttons.volumeUp, 6);
    assert.equal(sanitized.buttons.volumeDown, 7);
    assert.equal(sanitized.volumeStepPercent, 20);
    assert.equal(sanitizeGamepadBindings({ volumeStepPercent: 99 }).volumeStepPercent, 5);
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

    // Physical LB is raw index 6, RB is raw index 7, View is raw index 10 (menu=8), Menu is raw index 11 (playPause=9)
    const shoulderMenuState = extractAggregatedGamepadState([makePad([6, 7, 10, 11])], new Map());
    assert.equal(shoulderMenuState.buttons.bumperLeft, true);
    assert.equal(shoulderMenuState.buttons.bumperRight, true);
    assert.equal(shoulderMenuState.buttons.menu, true);
    assert.equal(shoulderMenuState.buttons.playPause, true);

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
    xpadButtons[6] = { pressed: true, value: 1 }; // View/Select on 11-btn xpad -> standard 8 (menu)
    xpadButtons[7] = { pressed: true, value: 1 }; // Start/Menu on 11-btn xpad -> standard 9 (playPause)
    const xpadState = extractAggregatedGamepadState(
      [{ index: 0, id: 'Microsoft X-Box 360 pad', mapping: '', axes: [0, 0, -1, 0, 0, -1, 0, 0], buttons: xpadButtons }],
      new Map()
    );
    assert.equal(xpadState.activeProfile, 'linux-xpad');
    assert.equal(xpadState.buttons.menu, true);
    assert.equal(xpadState.buttons.playPause, true);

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

  it('reads Right Stick Up/Down on DualSense axes[5] and Xbox BLE axes[2,3] accurately', () => {
    const calibration1 = {
      seenCenteredAxesByPad: new Map<number, Set<number>>(),
      observedAxesByPad: new Map<number, Set<number>>(),
      triggerAxesByPad: new Map<number, Set<number>>(),
    };
    const psButtons = Array.from({ length: 14 }, () => ({ pressed: false, value: 0 }));

    // DualSense layout: [LX, LY, RX, LT(-1), RT(-1), RY, HAT0X, HAT0Y]
    const psUp = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Sony Interactive Entertainment DualSense (054c:0ce6)',
          mapping: '',
          axes: [0, 0, 0.25, -1, -1, -0.9, 0, -1],
          buttons: psButtons,
        },
      ],
      calibration1
    );
    assert.equal(psUp.liveInput.dpad.up, true);
    assert.equal(psUp.directions.ArrowUp, true);
    // Note: first frame axes[5]=-0.9 needs release+center recovery if pressed on frame 1; test normal rest -> up/down:
    const calibration2 = {
      seenCenteredAxesByPad: new Map<number, Set<number>>(),
      observedAxesByPad: new Map<number, Set<number>>(),
      triggerAxesByPad: new Map<number, Set<number>>(),
    };
    extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Sony Interactive Entertainment DualSense (054c:0ce6)',
          mapping: '',
          axes: [0, 0, 0, -1, -1, 0, 0, 0],
          buttons: psButtons,
        },
      ],
      calibration2
    );
    const psStickUp = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Sony Interactive Entertainment DualSense (054c:0ce6)',
          mapping: '',
          axes: [0, 0, 0.25, -1, -1, -0.9, 0, -1],
          buttons: psButtons,
        },
      ],
      calibration2
    );
    assert.deepEqual(psStickUp.liveInput.rightStick, { x: 0.25, y: -0.9 });
    assert.equal(psStickUp.liveInput.dpad.up, true);
    assert.equal(psStickUp.scrollDeltaY < 0, true);

    const psStickDown = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Sony Interactive Entertainment DualSense (054c:0ce6)',
          mapping: '',
          axes: [0, 0, -0.35, -1, -1, 0.85, 0, 1],
          buttons: psButtons,
        },
      ],
      calibration2
    );
    assert.deepEqual(psStickDown.liveInput.rightStick, { x: -0.35, y: 0.85 });
    assert.equal(psStickDown.liveInput.dpad.down, true);
    assert.equal(psStickDown.scrollDeltaY > 0, true);

    // Xbox BLE layout: [LX, LY, RX, RY, LT(-1), RT(-1), HAT0X, HAT0Y]
    const xboxCal = {
      seenCenteredAxesByPad: new Map<number, Set<number>>(),
      observedAxesByPad: new Map<number, Set<number>>(),
      triggerAxesByPad: new Map<number, Set<number>>(),
    };
    const xboxState = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)',
          mapping: '',
          axes: [0, 0, 0.6, -0.75, -1, -1, 0, 0],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
        },
      ],
      xboxCal
    );
    assert.deepEqual(xboxState.liveInput.rightStick, { x: 0.6, y: -0.75 });
  });

  it('recovers D-Pad Up/Down and Right Stick Up/Down even if controller was woken by holding Up (-1.0) on frame 1', () => {
    const cal = {
      seenCenteredAxesByPad: new Map<number, Set<number>>(),
      observedAxesByPad: new Map<number, Set<number>>(),
      triggerAxesByPad: new Map<number, Set<number>>(),
      centerIdleStreakByPad: new Map<number, Map<number, number>>(),
    };
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));

    // Frame 1: user wakes 10-axis pad by pressing D-Pad Up on axes[7] AND axes[9] AND pushing Right Stick Up on axes[5]
    const wakeFrame = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: '8BitDo Ultimate Wireless (Vendor: 2dc8)',
          mapping: '',
          axes: [0, 0, 0, -1, -1, -1, 0, -1, 0, -1.0],
          buttons,
        },
      ],
      cal
    );
    assert.equal(wakeFrame.liveInput.dpad.up, true);

    // Frames 2..5: user releases to neutral center (while LT/RT remain at -1)
    for (let f = 0; f < 4; f += 1) {
      extractAggregatedGamepadState(
        [
          {
            index: 0,
            id: '8BitDo Ultimate Wireless (Vendor: 2dc8)',
            mapping: '',
            axes: [0, 0, 0, -1, -1, 0, 0, 0, 0, 3.2857],
            buttons,
          },
        ],
        cal
      );
    }

    // Now test D-Pad Down (axes[7]=1) and Right Stick Up (axes[5]=-0.85)
    const testDownUp = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: '8BitDo Ultimate Wireless (Vendor: 2dc8)',
          mapping: '',
          axes: [0, 0, 0, -1, -1, -0.85, 0, 1, 0, 3.2857],
          buttons,
        },
      ],
      cal
    );
    assert.equal(testDownUp.liveInput.dpad.down, true);
    assert.equal(testDownUp.directions.ArrowDown, true);
    assert.deepEqual(testDownUp.liveInput.rightStick, { x: 0, y: -0.85 });

    // Now test D-Pad Up again (axes[7]=-1) and Right Stick Down (axes[5]=0.9)
    const testUpDown = extractAggregatedGamepadState(
      [
        {
          index: 0,
          id: '8BitDo Ultimate Wireless (Vendor: 2dc8)',
          mapping: '',
          axes: [0, 0, 0, -1, -1, 0.9, 0, -1, 0, 3.2857],
          buttons,
        },
      ],
      cal
    );
    assert.equal(testUpDown.liveInput.dpad.up, true);
    assert.equal(testUpDown.directions.ArrowUp, true);
    assert.deepEqual(testUpDown.liveInput.rightStick, { x: 0, y: 0.9 });
  });
});

describe('shouldAcceptGamepadInput', () => {
  it('allows controller input only when document is visible, focused, and Electron window is not blurred', () => {
    assert.equal(
      shouldAcceptGamepadInput({
        documentHasFocus: true,
        visibilityState: 'visible',
        electronWindowFocused: null,
      }),
      true
    );
    assert.equal(
      shouldAcceptGamepadInput({
        documentHasFocus: true,
        visibilityState: 'visible',
        electronWindowFocused: true,
      }),
      true
    );
  });

  it('blocks background controller input when window is blurred, minimized, or hidden', () => {
    assert.equal(
      shouldAcceptGamepadInput({
        documentHasFocus: false,
        visibilityState: 'visible',
        electronWindowFocused: true,
      }),
      false
    );
    assert.equal(
      shouldAcceptGamepadInput({
        documentHasFocus: true,
        visibilityState: 'hidden',
        electronWindowFocused: true,
      }),
      false
    );
    assert.equal(
      shouldAcceptGamepadInput({
        documentHasFocus: true,
        visibilityState: 'visible',
        electronWindowFocused: false,
      }),
      false
    );
  });
});


