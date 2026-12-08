import type { SpatialDirection } from './spatialNav';
import {
  DEFAULT_GAMEPAD_BINDINGS,
  type GamepadBindableAction,
  type GamepadBindingsConfig,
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

export interface AggregatedGamepadState {
  activeName: string | null;
  directions: {
    ArrowUp: boolean;
    ArrowDown: boolean;
    ArrowLeft: boolean;
    ArrowRight: boolean;
  };
  buttons: Record<GamepadBindableAction, boolean>;
  /** All currently pressed raw button indices across active gamepads (used for live keybind capture) */
  pressedButtonIndices: number[];
  scrollDeltaY: number;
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
}

export function createGamepadAxisCalibrationState(): GamepadAxisCalibrationState {
  return {
    seenCenteredAxesByPad: new Map<number, Set<number>>(),
    observedAxesByPad: new Map<number, Set<number>>(),
    triggerAxesByPad: new Map<number, Set<number>>(),
  };
}

function isButtonDown(btn: GamepadButtonLike | null | undefined): boolean {
  if (!btn) return false;
  return Boolean(btn.pressed || (typeof btn.value === 'number' && btn.value > 0.5));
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
        }
      : calibrationOrCentered;

  const pressedButtonsSet = new Set<number>();

  const state: AggregatedGamepadState = {
    activeName: null,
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
      toggleChatLayout: false,
      toggleQuality: false,
      scrollUp: false,
      scrollDown: false,
    },
    pressedButtonIndices: [],
    scrollDeltaY: 0,
  };

  for (let i = 0; i < pads.length; i += 1) {
    const pad = pads[i];
    if (!pad) continue;

    if (!state.activeName) {
      state.activeName = pad.id || 'Game Controller';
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

    const axes = pad.axes ?? [];
    const buttons = pad.buttons ?? [];
    const triggerBtnActive = isAnyTriggerButtonActive(buttons);

    // Calibrate axes safely:
    // Any axis whose initial resting reading is <= -0.82 (like Linux evdev LT/RT resting at -1.0)
    // is permanently classified as an analog trigger axis so pressing/releasing triggers
    // NEVER marks it as a centered right-stick axis and NEVER causes infinite upward scrolling.
    for (let axisIdx = 0; axisIdx < axes.length; axisIdx += 1) {
      const val = axes[axisIdx];
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;

      if (!observedAxes.has(axisIdx)) {
        observedAxes.add(axisIdx);
        if (axisIdx >= 2 && !centeredAxes.has(axisIdx) && val <= TRIGGER_REST_THRESHOLD) {
          triggerAxes.add(axisIdx);
          centeredAxes.delete(axisIdx);
          continue;
        }
      }

      if (triggerAxes.has(axisIdx)) {
        continue;
      }

      if (!triggerBtnActive && Math.abs(val) < AXIS_CENTER_TOLERANCE) {
        centeredAxes.add(axisIdx);
      }
    }

    const lx = axes[0] ?? 0;
    const ly = axes[1] ?? 0;

    // 1. Standard W3C D-Pad buttons (12..15)
    const dpadBtnUp = isButtonDown(buttons[12]);
    const dpadBtnDown = isButtonDown(buttons[13]);
    const dpadBtnLeft = isButtonDown(buttons[14]);
    const dpadBtnRight = isButtonDown(buttons[15]);

    // 2. Non-standard Linux evdev D-Pad axes (ABS_HAT0X=axes[6], ABS_HAT0Y=axes[7])
    // Guarded by seenCenteredAxes AND !triggerAxes so analog triggers resting at -1.0 never misfire.
    const hasHatAxesXY = pad.mapping !== 'standard' && axes.length >= 8;
    const dpadAxisX =
      hasHatAxesXY && centeredAxes.has(6) && !triggerAxes.has(6) ? (axes[6] ?? 0) : 0;
    const dpadAxisY =
      hasHatAxesXY && centeredAxes.has(7) && !triggerAxes.has(7) ? (axes[7] ?? 0) : 0;

    // 3. HID 8-way HAT switch (axes[9]) used by DualShock/DualSense/8BitDo/Switch drivers
    const hat9 = axes.length >= 10 && !triggerAxes.has(9) ? decodeHatSwitchAxis(axes[9]) : null;

    state.directions.ArrowUp =
      state.directions.ArrowUp ||
      dpadBtnUp ||
      ly < -STICK_DEADZONE ||
      dpadAxisY < -DPAD_AXIS_THRESHOLD ||
      Boolean(hat9?.up);

    state.directions.ArrowDown =
      state.directions.ArrowDown ||
      dpadBtnDown ||
      ly > STICK_DEADZONE ||
      dpadAxisY > DPAD_AXIS_THRESHOLD ||
      Boolean(hat9?.down);

    state.directions.ArrowLeft =
      state.directions.ArrowLeft ||
      dpadBtnLeft ||
      lx < -STICK_DEADZONE ||
      dpadAxisX < -DPAD_AXIS_THRESHOLD ||
      Boolean(hat9?.left);

    state.directions.ArrowRight =
      state.directions.ArrowRight ||
      dpadBtnRight ||
      lx > STICK_DEADZONE ||
      dpadAxisX > DPAD_AXIS_THRESHOLD ||
      Boolean(hat9?.right);

    for (let btnIdx = 0; btnIdx < buttons.length; btnIdx += 1) {
      if (isButtonDown(buttons[btnIdx])) {
        pressedButtonsSet.add(btnIdx);
      }
    }

    for (const action of BINDABLE_ACTIONS) {
      const mappedIdx = bindings.buttons[action];
      if (typeof mappedIdx === 'number' && mappedIdx >= 0 && isButtonDown(buttons[mappedIdx])) {
        state.buttons[action] = true;
      }
    }

    // Right analog stick vertical scroll (only from verified centered non-trigger axes)
    if (bindings.enableRightStickScroll && state.scrollDeltaY === 0) {
      let ry = 0;
      if (pad.mapping === 'standard') {
        if (!triggerAxes.has(3)) {
          ry = axes[3] ?? 0;
        }
      } else if (centeredAxes.has(4) && !triggerAxes.has(4)) {
        ry = axes[4] ?? 0;
      } else if (centeredAxes.has(3) && !triggerAxes.has(3)) {
        ry = axes[3] ?? 0;
      }

      if (Math.abs(ry) > SCROLL_DEADZONE) {
        state.scrollDeltaY = Math.round(ry * 16);
      }
    }
  }

  state.pressedButtonIndices = Array.from(pressedButtonsSet).sort((a, b) => a - b);
  return state;
}
