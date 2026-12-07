import type { SpatialDirection } from './spatialNav';

export type GamepadAction =
  | SpatialDirection
  | 'confirm'
  | 'back'
  | 'actionX'
  | 'actionY'
  | 'bumperLeft'
  | 'bumperRight'
  | 'menu';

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
  buttons: {
    confirm: boolean;
    back: boolean;
    actionX: boolean;
    actionY: boolean;
    bumperLeft: boolean;
    bumperRight: boolean;
    menu: boolean;
  };
  scrollDeltaY: number;
}

export const STICK_DEADZONE = 0.52;
export const SCROLL_DEADZONE = 0.25;
const AXIS_CENTER_TOLERANCE = 0.25;
const DPAD_AXIS_THRESHOLD = 0.5;

function isButtonDown(btn: GamepadButtonLike | null | undefined): boolean {
  if (!btn) return false;
  return Boolean(btn.pressed || (typeof btn.value === 'number' && btn.value > 0.5));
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

export function extractAggregatedGamepadState(
  pads: ReadonlyArray<GamepadLike | null | undefined>,
  seenCenteredAxesByPad: Map<number, Set<number>>
): AggregatedGamepadState {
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
      actionX: false,
      actionY: false,
      bumperLeft: false,
      bumperRight: false,
      menu: false,
    },
    scrollDeltaY: 0,
  };

  for (let i = 0; i < pads.length; i += 1) {
    const pad = pads[i];
    if (!pad) continue;

    if (!state.activeName) {
      state.activeName = pad.id || 'Game Controller';
    }

    const padKey = typeof pad.index === 'number' ? pad.index : i;
    let centeredAxes = seenCenteredAxesByPad.get(padKey);
    if (!centeredAxes) {
      centeredAxes = new Set<number>();
      seenCenteredAxesByPad.set(padKey, centeredAxes);
    }

    const axes = pad.axes ?? [];
    const buttons = pad.buttons ?? [];

    for (let axisIdx = 0; axisIdx < axes.length; axisIdx += 1) {
      const val = axes[axisIdx];
      if (typeof val === 'number' && Number.isFinite(val) && Math.abs(val) < AXIS_CENTER_TOLERANCE) {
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
    // Guarded by seenCenteredAxes so analog triggers resting at -1.0 never misfire.
    const hasHatAxesXY = pad.mapping !== 'standard' && axes.length >= 8;
    const dpadAxisX = hasHatAxesXY && centeredAxes.has(6) ? (axes[6] ?? 0) : 0;
    const dpadAxisY = hasHatAxesXY && centeredAxes.has(7) ? (axes[7] ?? 0) : 0;

    // 3. HID 8-way HAT switch (axes[9]) used by DualShock/DualSense/8BitDo/Switch drivers
    const hat9 = axes.length >= 10 ? decodeHatSwitchAxis(axes[9]) : null;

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

    state.buttons.confirm = state.buttons.confirm || isButtonDown(buttons[0]);
    state.buttons.back = state.buttons.back || isButtonDown(buttons[1]);
    state.buttons.actionX = state.buttons.actionX || isButtonDown(buttons[2]);
    state.buttons.actionY = state.buttons.actionY || isButtonDown(buttons[3]);
    state.buttons.bumperLeft = state.buttons.bumperLeft || isButtonDown(buttons[4]);
    state.buttons.bumperRight = state.buttons.bumperRight || isButtonDown(buttons[5]);
    state.buttons.menu = state.buttons.menu || isButtonDown(buttons[9]);

    const ry =
      pad.mapping === 'standard'
        ? (axes[3] ?? 0)
        : centeredAxes.has(4)
          ? (axes[4] ?? 0)
          : centeredAxes.has(3)
            ? (axes[3] ?? 0)
            : 0;
    if (Math.abs(ry) > SCROLL_DEADZONE && state.scrollDeltaY === 0) {
      state.scrollDeltaY = Math.round(ry * 16);
    }
  }

  return state;
}
