import type { SpatialDirection } from './spatialNav';
import {
  DEFAULT_GAMEPAD_BINDINGS,
  type GamepadBindableAction,
  type GamepadBindingsConfig,
  type GamepadMappingProfile,
  type ResolvedGamepadMappingProfile,
} from './gamepadBindings';

export type GamepadAction = SpatialDirection | GamepadBindableAction;

export interface GamepadButtonLike {
  pressed?: boolean;
  value?: number;
}

export interface GamepadLike {
  index?: number;
  id?: string;
  mapping?: string;
  axes?: ReadonlyArray<number>;
  buttons?: ReadonlyArray<GamepadButtonLike | null | undefined>;
}

export interface GamepadLiveInputSnapshot {
  pressedButtonIndices: number[];
  dpad: {
    up: boolean;
    down: boolean;
    left: boolean;
    right: boolean;
  };
  leftStick: { x: number; y: number };
  rightStick: { x: number; y: number };
  triggers: { lt: number; rt: number };
}

export interface AggregatedGamepadState {
  activeName: string | null;
  activeProfile: ResolvedGamepadMappingProfile | null;
  directions: {
    ArrowUp: boolean;
    ArrowDown: boolean;
    ArrowLeft: boolean;
    ArrowRight: boolean;
  };
  buttons: Record<GamepadBindableAction, boolean>;
  /** All currently pressed normalized button indices across active gamepads (used for live keybind capture) */
  pressedButtonIndices: number[];
  scrollDeltaY: number;
  liveInput: GamepadLiveInputSnapshot;
}

export const STICK_DEADZONE = 0.52;
export const SCROLL_DEADZONE = 0.28;
const AXIS_CENTER_TOLERANCE = 0.25;
const TRIGGER_REST_THRESHOLD = -0.82;
const DPAD_AXIS_THRESHOLD = 0.5;

export interface GamepadAxisCalibrationState {
  seenCenteredAxesByPad: Map<number, Set<number>>;
  observedAxesByPad: Map<number, Set<number>>;
  triggerAxesByPad: Map<number, Set<number>>;
  centerIdleStreakByPad?: Map<number, Map<number, number>>;
}

export function createGamepadAxisCalibrationState(): GamepadAxisCalibrationState {
  return {
    seenCenteredAxesByPad: new Map<number, Set<number>>(),
    observedAxesByPad: new Map<number, Set<number>>(),
    triggerAxesByPad: new Map<number, Set<number>>(),
    centerIdleStreakByPad: new Map<number, Map<number, number>>(),
  };
}

/**
 * Resolves the button layout profile for a connected controller.
 *
 * On Linux (Fedora / Flatpak / Electron / Chromium), Bluetooth Xbox Wireless Controllers
 * (045e:02e0 / 02fd / 0b13 / 0b20 / 0b22), 8BitDo controllers (2dc8:*), and generic Android-HID
 * pads often report `mapping: ""` with raw kernel `BTN_GAMEPAD` indices containing unused gaps
 * at index 2 (`BTN_C`) and index 5 (`BTN_Z`), shifting X -> 3, Y -> 4, LB -> 6, RB -> 7,
 * View -> 10, Menu -> 11, Guide -> 12, L3 -> 13, R3 -> 14.
 */
export function detectGamepadMappingProfile(
  pad: GamepadLike,
  preferredProfile: GamepadMappingProfile = 'auto'
): ResolvedGamepadMappingProfile {
  if (preferredProfile !== 'auto') {
    return preferredProfile;
  }

  if (pad.mapping === 'standard') {
    return 'standard';
  }

  const id = (pad.id || '').toLowerCase();
  const btnCount = pad.buttons?.length ?? 0;
  const axesCount = pad.axes?.length ?? 0;

  if (/054c|sony|dualsense|dualshock|playstation/i.test(id)) {
    return 'playstation-raw';
  }

  if (/057e|nintendo|pro controller|joy-con/i.test(id)) {
    return 'nintendo-raw';
  }

  if (/dinput|directinput|joystick|usb gamepad|pc gamepad|generic/i.test(id)) {
    return 'dinput-raw';
  }
  if (btnCount === 11) {
    return 'linux-xpad';
  }

  if (
    (btnCount >= 14 && axesCount >= 6) ||
    (/xbox|045e|8bitdo|2dc8|stadia|18d1|luna|0171/i.test(id) && btnCount >= 12)
  ) {
    return 'linux-hid';
  }

  return 'standard';
}

/**
 * Raw -> Standard W3C index lookup tables for non-standard Linux evdev/HID controllers.
 * Maps each W3C Standard button index (0..17) to the raw `pad.buttons[rawIdx]` index.
 * Indices 12..15 (D-Pad) are intentionally left unmapped (`undefined`) on non-standard pads
 * because Linux raw drivers report D-Pad on `axes[6]/axes[7]` or `axes[9]`, while raw
 * buttons 12..15 are Guide/L3/R3/Share.
 */
const STANDARD_TO_RAW_MAP: Record<
  Exclude<ResolvedGamepadMappingProfile, 'standard'>,
  Partial<Record<number, number>>
> = {
  // DirectInput / Generic USB gamepads
  'dinput-raw': {
    0: 0,
    1: 1,
    2: 2,
    3: 3,
    4: 4,
    5: 5,
    6: 6,
    7: 7,
    8: 8,
    9: 9,
    10: 10,
    11: 11,
  },
  // Linux hid-generic / hid-microsoft / Bluetooth Xbox / 8BitDo (BTN_C=2 & BTN_Z=5 gaps)
  'linux-hid': {
    0: 0, // A / South
    1: 1, // B / East
    2: 3, // X / West (raw 3 -> fixes X appearing as Y)
    3: 4, // Y / North (raw 4 -> fixes Y appearing as LB)
    4: 6, // LB / L1
    5: 7, // RB / R1
    6: 8, // LT / L2
    7: 9, // RT / R2
    8: 10, // View / Back / Select
    9: 11, // Menu / Start
    10: 13, // L3
    11: 14, // R3
    16: 12, // Guide / Xbox / Home
    17: 15, // Share / Capture
  },
  // Linux wired USB xpad (11 buttons, no BTN_C/BTN_Z gaps)
  'linux-xpad': {
    0: 0, // A
    1: 1, // B
    2: 2, // X
    3: 3, // Y
    4: 4, // LB
    5: 5, // RB
    8: 6, // View / Back
    9: 7, // Menu / Start
    10: 9, // L3
    11: 10, // R3
    16: 8, // Guide
  },
  // Linux raw DualShock 4 / DualSense (Square & Triangle swapped vs W3C, PS=10, L3=11, R3=12)
  'playstation-raw': {
    0: 0, // Cross
    1: 1, // Circle
    2: 3, // Square
    3: 2, // Triangle
    4: 4, // L1
    5: 5, // R1
    6: 6, // L2
    7: 7, // R2
    8: 8, // Share / Create
    9: 9, // Options
    10: 11, // L3
    11: 12, // R3
    16: 10, // PS
    17: 13, // Touchpad / Mute
  },
  // Linux raw Nintendo Switch Pro / Joy-Con
  'nintendo-raw': {
    0: 1, // A (Confirm)
    1: 0, // B (Back)
    2: 3, // X
    3: 2, // Y
    4: 4, // L
    5: 5, // R
    6: 6, // ZL
    7: 7, // ZR
    8: 8, // Minus
    9: 9, // Plus
    10: 11, // L3
    11: 12, // R3
    16: 10, // Home
    17: 13, // Capture
  },
};

export function normalizeGamepadButtons(
  pad: GamepadLike,
  profile: ResolvedGamepadMappingProfile
): ReadonlyArray<GamepadButtonLike | null | undefined> {
  const rawButtons = pad.buttons ?? [];
  if (profile === 'standard') {
    return rawButtons;
  }

  const table = STANDARD_TO_RAW_MAP[profile];
  const normalized: Array<GamepadButtonLike | undefined> = new Array(18);
  for (const [stdKey, rawIdx] of Object.entries(table)) {
    const stdIdx = Number(stdKey);
    if (typeof rawIdx === 'number' && rawIdx >= 0 && rawIdx < rawButtons.length) {
      normalized[stdIdx] = rawButtons[rawIdx] ?? undefined;
    }
  }
  return normalized;
}

function isButtonDown(btn: GamepadButtonLike | null | undefined): boolean {
  if (!btn) return false;
  return Boolean(btn.pressed || (typeof btn.value === 'number' && btn.value > 0.5));
}

function readTriggerMagnitude(btn: GamepadButtonLike | null | undefined): number {
  if (!btn) return 0;
  if (typeof btn.value === 'number' && Number.isFinite(btn.value)) {
    return Math.max(0, Math.min(1, btn.value));
  }
  return btn.pressed ? 1 : 0;
}

function clampStickAxis(val: number): number {
  if (!Number.isFinite(val)) return 0;
  const clamped = Math.max(-1, Math.min(1, val));
  return Math.abs(clamped) < 0.08 ? 0 : Math.round(clamped * 20) / 20;
}

function isAnyTriggerButtonActive(
  buttons: ReadonlyArray<GamepadButtonLike | null | undefined>
): boolean {
  const lt = buttons[6];
  const rt = buttons[7];
  const ltActive = Boolean(lt && (lt.pressed || (typeof lt.value === 'number' && lt.value > 0.08)));
  const rtActive = Boolean(rt && (rt.pressed || (typeof rt.value === 'number' && rt.value > 0.08)));
  return ltActive || rtActive;
}

/**
 * Decodes W3C/Chromium Linux HID 8-way hat switch values on `axes[9]`.
 * Standard Chromium hat steps:
 *   N=-1.0, NE=-5/7, E=-3/7, SE=-1/7, S=+1/7, SW=+3/7, W=+5/7, NW=+1.0, Neutral>1.15 (typically 3.2857).
 * Value 0.0 sits cleanly outside all 8 step windows so drivers reporting 0 at rest stay neutral.
 */
export function decodeHatSwitchAxis(value: number | undefined): {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
} {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < -1.08 || value > 1.08) {
    return { up: false, down: false, left: false, right: false };
  }

  const near = (target: number) => Math.abs(value - target) <= 0.1;

  const n = near(-1.0);
  const ne = near(-5 / 7);
  const e = near(-3 / 7);
  const se = near(-1 / 7);
  const s = near(1 / 7);
  const sw = near(3 / 7);
  const w = near(5 / 7);
  const nw = near(1.0);

  return {
    up: n || ne || nw,
    down: s || se || sw,
    left: w || nw || sw,
    right: e || ne || se,
  };
}

const BINDABLE_ACTIONS: ReadonlyArray<GamepadBindableAction> = [
  'confirm',
  'back',
  'bumperLeft',
  'bumperRight',
  'actionX',
  'actionY',
  'menu',
  'playPause',
  'volumeUp',
  'volumeDown',
  'toggleChatLayout',
  'toggleQuality',
  'scrollUp',
  'scrollDown',
];

export function extractAggregatedGamepadState(
  pads: ReadonlyArray<GamepadLike | null | undefined>,
  calibrationOrCentered: Map<number, Set<number>> | GamepadAxisCalibrationState,
  bindings: GamepadBindingsConfig = DEFAULT_GAMEPAD_BINDINGS
): AggregatedGamepadState {
  const calibration: GamepadAxisCalibrationState =
    calibrationOrCentered instanceof Map
      ? {
          seenCenteredAxesByPad: calibrationOrCentered,
          observedAxesByPad: new Map<number, Set<number>>(),
          triggerAxesByPad: new Map<number, Set<number>>(),
          centerIdleStreakByPad: new Map<number, Map<number, number>>(),
        }
      : {
          ...calibrationOrCentered,
          centerIdleStreakByPad:
            calibrationOrCentered.centerIdleStreakByPad ?? new Map<number, Map<number, number>>(),
        };

  const pressedButtonsSet = new Set<number>();

  const state: AggregatedGamepadState = {
    activeName: null,
    activeProfile: null,
    directions: {
      ArrowUp: false,
      ArrowDown: false,
      ArrowLeft: false,
      ArrowRight: false,
    },
    buttons: {
      confirm: false,
      back: false,
      bumperLeft: false,
      bumperRight: false,
      actionX: false,
      actionY: false,
      menu: false,
      playPause: false,
      volumeUp: false,
      volumeDown: false,
      toggleChatLayout: false,
      toggleQuality: false,
      scrollUp: false,
      scrollDown: false,
    },
    pressedButtonIndices: [],
    scrollDeltaY: 0,
    liveInput: {
      pressedButtonIndices: [],
      dpad: { up: false, down: false, left: false, right: false },
      leftStick: { x: 0, y: 0 },
      rightStick: { x: 0, y: 0 },
      triggers: { lt: 0, rt: 0 },
    },
  };

  const preferredProfile = bindings.mappingProfile ?? 'auto';
  let bestLeftMag = 0;
  let bestRightMag = 0;

  for (let i = 0; i < pads.length; i += 1) {
    const pad = pads[i];
    if (!pad) continue;

    const resolvedProfile = detectGamepadMappingProfile(pad, preferredProfile);

    if (!state.activeName) {
      state.activeName = pad.id || 'Game Controller';
      state.activeProfile = resolvedProfile;
    }

    const padKey = typeof pad.index === 'number' ? pad.index : i;
    let centeredAxes = calibration.seenCenteredAxesByPad.get(padKey);
    if (!centeredAxes) {
      centeredAxes = new Set<number>();
      calibration.seenCenteredAxesByPad.set(padKey, centeredAxes);
    }
    let observedAxes = calibration.observedAxesByPad.get(padKey);
    if (!observedAxes) {
      observedAxes = new Set<number>();
      calibration.observedAxesByPad.set(padKey, observedAxes);
    }
    let triggerAxes = calibration.triggerAxesByPad.get(padKey);
    if (!triggerAxes) {
      triggerAxes = new Set<number>();
      calibration.triggerAxesByPad.set(padKey, triggerAxes);
    }
    let idleStreaks = calibration.centerIdleStreakByPad!.get(padKey);
    if (!idleStreaks) {
      idleStreaks = new Map<number, number>();
      calibration.centerIdleStreakByPad!.set(padKey, idleStreaks);
    }

    const axes = pad.axes ?? [];
    const buttons = normalizeGamepadButtons(pad, resolvedProfile);
    const triggerBtnActive = isAnyTriggerButtonActive(buttons);
    const hasHatAxesXY = pad.mapping !== 'standard' && axes.length >= 8;

    // Calibrate axes safely:
    // 1. Standard W3C controllers and non-standard D-Pad hat axes (6, 7, 9) NEVER classify as analog triggers.
    // 2. Non-standard axes [2..5] resting <= -0.82 (like Linux evdev LT/RT at -1.0) are marked as triggerAxes
    //    so trigger sweeps through 0.0 never cause infinite upward scrolling.
    // 3. If the user woke the controller by pushing Right Stick Up (-1.0), once the stick rests at center
    //    (within ±0.08 with triggers idle for >= 4 consecutive frames) it recovers cleanly into centeredAxes.
    for (let axisIdx = 0; axisIdx < axes.length; axisIdx += 1) {
      const val = axes[axisIdx];
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;

      const isKnownHatAxis =
        pad.mapping !== 'standard' &&
        ((axes.length >= 8 && (axisIdx === 6 || axisIdx === 7)) ||
          (axes.length >= 10 && axisIdx === 9));

      if (isKnownHatAxis) {
        observedAxes.add(axisIdx);
        triggerAxes.delete(axisIdx);
        if (Math.abs(val) < AXIS_CENTER_TOLERANCE) {
          centeredAxes.add(axisIdx);
        }
        continue;
      }

      if (pad.mapping === 'standard') {
        observedAxes.add(axisIdx);
        triggerAxes.delete(axisIdx);
        centeredAxes.add(axisIdx);
        continue;
      }

      if (!observedAxes.has(axisIdx)) {
        observedAxes.add(axisIdx);
        if (axisIdx >= 2 && axisIdx <= 5 && !centeredAxes.has(axisIdx) && val <= TRIGGER_REST_THRESHOLD) {
          triggerAxes.add(axisIdx);
          centeredAxes.delete(axisIdx);
          idleStreaks.set(axisIdx, 0);
          continue;
        }
      }

      if (triggerAxes.has(axisIdx)) {
        if (!triggerBtnActive && Math.abs(val) < 0.08) {
          const streak = (idleStreaks.get(axisIdx) ?? 0) + 1;
          idleStreaks.set(axisIdx, streak);
          if (streak >= 4) {
            triggerAxes.delete(axisIdx);
            centeredAxes.add(axisIdx);
            idleStreaks.delete(axisIdx);
          }
        } else {
          idleStreaks.set(axisIdx, 0);
        }
        continue;
      }

      if (!triggerBtnActive && Math.abs(val) < AXIS_CENTER_TOLERANCE) {
        centeredAxes.add(axisIdx);
      }
    }

    const lx = axes[0] ?? 0;
    const ly = axes[1] ?? 0;
    const cleanLx = clampStickAxis(lx);
    const cleanLy = clampStickAxis(ly);
    const leftMag = Math.hypot(cleanLx, cleanLy);
    if (leftMag > bestLeftMag) {
      bestLeftMag = leftMag;
      state.liveInput.leftStick = { x: cleanLx, y: cleanLy };
    }

    // 1. Standard W3C D-Pad buttons (12..15) — only active on 'standard' profile so Guide/L3/R3 never misfire
    const dpadBtnUp = isButtonDown(buttons[12]);
    const dpadBtnDown = isButtonDown(buttons[13]);
    const dpadBtnLeft = isButtonDown(buttons[14]);
    const dpadBtnRight = isButtonDown(buttons[15]);

    // 2. Non-standard Linux evdev D-Pad axes (ABS_HAT0X=axes[6], ABS_HAT0Y=axes[7])
    // Guarded by centeredAxes AND !triggerAxes so analog triggers resting at -1.0 never misfire.
    // Also support 6-axis digital-trigger Nintendo controllers that report HAT0X/HAT0Y on axes[4]/axes[5].
    const hasNintendo6AxisHat =
      pad.mapping !== 'standard' &&
      resolvedProfile === 'nintendo-raw' &&
      axes.length === 6 &&
      !triggerAxes.has(2) &&
      !triggerAxes.has(3) &&
      !triggerAxes.has(4) &&
      !triggerAxes.has(5);

    const dpadAxisX = hasHatAxesXY
      ? (centeredAxes.has(6) || centeredAxes.has(7)) && !triggerAxes.has(6)
        ? (axes[6] ?? 0)
        : 0
      : hasNintendo6AxisHat && centeredAxes.has(4)
        ? (axes[4] ?? 0)
        : 0;
    const dpadAxisY = hasHatAxesXY
      ? (centeredAxes.has(7) || centeredAxes.has(6)) && !triggerAxes.has(7)
        ? (axes[7] ?? 0)
        : 0
      : hasNintendo6AxisHat && centeredAxes.has(5)
        ? (axes[5] ?? 0)
        : 0;

    // 3. HID 8-way HAT switch (axes[9]) used by DualShock/DualSense/8BitDo/Switch drivers
    const hat9 = axes.length >= 10 && !triggerAxes.has(9) ? decodeHatSwitchAxis(axes[9]) : null;

    const dpadUp = dpadBtnUp || dpadAxisY < -DPAD_AXIS_THRESHOLD || Boolean(hat9?.up);
    const dpadDown = dpadBtnDown || dpadAxisY > DPAD_AXIS_THRESHOLD || Boolean(hat9?.down);
    const dpadLeft = dpadBtnLeft || dpadAxisX < -DPAD_AXIS_THRESHOLD || Boolean(hat9?.left);
    const dpadRight = dpadBtnRight || dpadAxisX > DPAD_AXIS_THRESHOLD || Boolean(hat9?.right);

    state.liveInput.dpad.up = state.liveInput.dpad.up || dpadUp;
    state.liveInput.dpad.down = state.liveInput.dpad.down || dpadDown;
    state.liveInput.dpad.left = state.liveInput.dpad.left || dpadLeft;
    state.liveInput.dpad.right = state.liveInput.dpad.right || dpadRight;

    state.directions.ArrowUp = state.directions.ArrowUp || dpadUp || ly < -STICK_DEADZONE;
    state.directions.ArrowDown = state.directions.ArrowDown || dpadDown || ly > STICK_DEADZONE;
    state.directions.ArrowLeft = state.directions.ArrowLeft || dpadLeft || lx < -STICK_DEADZONE;
    state.directions.ArrowRight = state.directions.ArrowRight || dpadRight || lx > STICK_DEADZONE;

    const effectiveButtons: Array<GamepadButtonLike | null | undefined> = Array.from(buttons);
    if (triggerAxes.size > 0) {
      const sortedTriggerAxes = Array.from(triggerAxes).sort((a, b) => a - b);
      const ltAxisIdx = sortedTriggerAxes[0];
      const rtAxisIdx = sortedTriggerAxes.length > 1 ? sortedTriggerAxes[1] : undefined;
      if (typeof ltAxisIdx === 'number' && typeof axes[ltAxisIdx] === 'number') {
        const ltMag = Math.max(0, Math.min(1, (axes[ltAxisIdx] + 1) / 2));
        if (ltMag > readTriggerMagnitude(effectiveButtons[6])) {
          effectiveButtons[6] = { pressed: ltMag > 0.45, value: ltMag };
        }
      }
      if (typeof rtAxisIdx === 'number' && typeof axes[rtAxisIdx] === 'number') {
        const rtMag = Math.max(0, Math.min(1, (axes[rtAxisIdx] + 1) / 2));
        if (rtMag > readTriggerMagnitude(effectiveButtons[7])) {
          effectiveButtons[7] = { pressed: rtMag > 0.45, value: rtMag };
        }
      }
    }

    for (let btnIdx = 0; btnIdx < effectiveButtons.length; btnIdx += 1) {
      if (isButtonDown(effectiveButtons[btnIdx])) {
        pressedButtonsSet.add(btnIdx);
      }
    }

    state.liveInput.triggers.lt = Math.max(
      state.liveInput.triggers.lt,
      readTriggerMagnitude(effectiveButtons[6])
    );
    state.liveInput.triggers.rt = Math.max(
      state.liveInput.triggers.rt,
      readTriggerMagnitude(effectiveButtons[7])
    );

    for (const action of BINDABLE_ACTIONS) {
      const mappedIdx = bindings.buttons[action];
      if (typeof mappedIdx === 'number' && mappedIdx >= 0) {
        const isDpadMatch =
          (mappedIdx === 12 && dpadUp) ||
          (mappedIdx === 13 && dpadDown) ||
          (mappedIdx === 14 && dpadLeft) ||
          (mappedIdx === 15 && dpadRight);
        if (isDpadMatch || isButtonDown(effectiveButtons[mappedIdx])) {
          state.buttons[action] = true;
        }
      }
    }

    let rx = 0;
    let ry = 0;
    if (pad.mapping === 'standard') {
      rx = axes[2] ?? 0;
      ry = axes[3] ?? 0;
    } else {
      const maxStickIdx = hasNintendo6AxisHat ? 3 : 5;
      const stickRange = [2, 3, 4, 5].filter((idx) => idx <= maxStickIdx && idx < axes.length);
      const nonTriggerAxes = stickRange.filter((idx) => !triggerAxes.has(idx));
      const triggerCountInStickRange = stickRange.length - nonTriggerAxes.length;
      const centeredStickAxes = nonTriggerAxes.filter((idx) => centeredAxes.has(idx));

      if (triggerCountInStickRange >= 2 && nonTriggerAxes.length === 2) {
        rx = axes[nonTriggerAxes[0]] ?? 0;
        ry = axes[nonTriggerAxes[1]] ?? 0;
      } else if (centeredStickAxes.length >= 2) {
        rx = axes[centeredStickAxes[0]] ?? 0;
        ry = axes[centeredStickAxes[1]] ?? 0;
      } else if (centeredStickAxes.length === 1) {
        const onlyIdx = centeredStickAxes[0];
        if (onlyIdx === 2 || onlyIdx === 3) {
          rx = axes[onlyIdx] ?? 0;
        } else {
          ry = axes[onlyIdx] ?? 0;
        }
      }
    }

    const cleanRx = clampStickAxis(rx);
    const cleanRy = clampStickAxis(ry);
    const rightMag = Math.hypot(cleanRx, cleanRy);
    if (rightMag > bestRightMag) {
      bestRightMag = rightMag;
      state.liveInput.rightStick = { x: cleanRx, y: cleanRy };
    }

    // Right analog stick vertical scroll (only from verified centered non-trigger axes)
    if (bindings.enableRightStickScroll && state.scrollDeltaY === 0) {
      if (Math.abs(ry) > SCROLL_DEADZONE) {
        state.scrollDeltaY = Math.round(ry * 16);
      }
    }
  }

  const sortedPressed = Array.from(pressedButtonsSet).sort((a, b) => a - b);
  state.pressedButtonIndices = sortedPressed;
  state.liveInput.pressedButtonIndices = sortedPressed;
  return state;
}

export interface GamepadWindowFocusState {
  documentHasFocus: boolean;
  visibilityState: string;
  electronWindowFocused: boolean | null;
}

/**
 * Blocks Linux/Electron background evdev controller polling whenever CouchCast
 * is not actively focused and visible on screen.
 */
export function shouldAcceptGamepadInput(state: GamepadWindowFocusState): boolean {
  if (state.visibilityState !== 'visible') {
    return false;
  }
  if (!state.documentHasFocus) {
    return false;
  }
  if (state.electronWindowFocused === false) {
    return false;
  }
  return true;
}

