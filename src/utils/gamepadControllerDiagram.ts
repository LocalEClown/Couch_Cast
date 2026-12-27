import {
  GAMEPAD_BINDING_DESCRIPTORS,
  type GamepadBindableAction,
  type GamepadBindingsConfig,
  type ResolvedGamepadMappingProfile,
} from './gamepadBindings';
import type { GamepadLiveInputSnapshot } from './gamepadInput';

export type ControllerCalloutZone = 'left' | 'top' | 'right';

export type ControllerCalloutId =
  | 'lt'
  | 'lb'
  | 'leftStick'
  | 'dpad'
  | 'view'
  | 'guide'
  | 'menu'
  | 'rt'
  | 'rb'
  | 'y'
  | 'b'
  | 'x'
  | 'a'
  | 'rightStick';

export interface ControllerCalloutDescriptor {
  id: ControllerCalloutId;
  zone: ControllerCalloutZone;
  /** Normalized W3C button index for clickable/bindable controls, or null for directional-only D-Pad */
  buttonIndex: number | null;
  hardwareLabel: string;
  secondaryHint?: string;
  boundAction: GamepadBindableAction | null;
  actionLabel: string;
  isPressed: boolean;
  isHighlighted: boolean;
  isCapturing: boolean;
  /** SVG anchor point on the controller silhouette (960x520 coordinate space) */
  anchorX: number;
  anchorY: number;
  /** SVG terminal point touching the callout card (960x520 coordinate space) */
  calloutX: number;
  calloutY: number;
  /** Optional intermediate elbow waypoints for clean non-overlapping leader lines */
  elbowPoints?: ReadonlyArray<[number, number]>;
}

const ACTION_SHORT_LABELS: Record<GamepadBindableAction, string> = {
  confirm: 'Select / Confirm',
  back: 'Back / Mini Player',
  bumperLeft: 'Previous Tab',
  bumperRight: 'Next Tab',
  actionX: 'Sidebar / Mute Audio',
  actionY: 'Mini Player / Chat Mode',
  menu: 'Settings / OSD',
  playPause: 'Play / Pause Stream',
  volumeUp: 'Volume Up',
  volumeDown: 'Volume Down',
  toggleChatLayout: 'Move & Resize Chat',
  toggleQuality: 'Video Quality Menu',
  scrollUp: 'Scroll Up',
  scrollDown: 'Scroll Down',
};

export function getShortActionLabel(
  action: GamepadBindableAction,
  bindings?: Pick<GamepadBindingsConfig, 'bumperSwitchFollowedLive'>
): string {
  if (bindings?.bumperSwitchFollowedLive) {
    if (action === 'bumperLeft') return 'Prev Tab / Followed';
    if (action === 'bumperRight') return 'Next Tab / Followed';
  }
  return (
    ACTION_SHORT_LABELS[action] ??
    GAMEPAD_BINDING_DESCRIPTORS.find((d) => d.action === action)?.label ??
    action
  );
}

export function getHardwareButtonNames(
  profile: ResolvedGamepadMappingProfile | null | undefined
): Record<ControllerCalloutId, string> {
  if (profile === 'playstation-raw') {
    return {
      lt: 'L2 Trigger',
      lb: 'L1 Bumper',
      leftStick: 'Left Stick · L3',
      dpad: 'D-Pad',
      view: 'Create / Share',
      guide: 'PS Button',
      menu: 'Options',
      rt: 'R2 Trigger',
      rb: 'R1 Bumper',
      y: 'Triangle',
      b: 'Circle',
      x: 'Square',
      a: 'Cross',
      rightStick: 'Right Stick · R3',
    };
  }
  if (profile === 'nintendo-raw') {
    return {
      lt: 'ZL Trigger',
      lb: 'L Bumper',
      leftStick: 'Left Stick · L3',
      dpad: 'D-Pad',
      view: 'Minus (−)',
      guide: 'Home',
      menu: 'Plus (+)',
      rt: 'ZR Trigger',
      rb: 'R Bumper',
      y: 'X Button',
      b: 'A Button',
      x: 'Y Button',
      a: 'B Button',
      rightStick: 'Right Stick · R3',
    };
  }
  return {
    lt: 'LT Trigger',
    lb: 'LB Bumper',
    leftStick: 'Left Stick · L3',
    dpad: 'D-Pad',
    view: 'View / Back',
    guide: 'Guide / Home',
    menu: 'Menu / Start',
    rt: 'RT Trigger',
    rb: 'RB Bumper',
    y: 'Y Button',
    b: 'B Button',
    x: 'X Button',
    a: 'A Button',
    rightStick: 'Right Stick · R3',
  };
}

export function findActionBoundToButton(
  bindings: GamepadBindingsConfig,
  buttonIndex: number | null
): GamepadBindableAction | null {
  if (buttonIndex === null) return null;
  for (const desc of GAMEPAD_BINDING_DESCRIPTORS) {
    if (bindings.buttons[desc.action] === buttonIndex) {
      return desc.action;
    }
  }
  return null;
}

export function buildControllerDiagramCallouts(options: {
  bindings: GamepadBindingsConfig;
  profile: ResolvedGamepadMappingProfile | null;
  liveInput: GamepadLiveInputSnapshot | null;
  highlightedAction: GamepadBindableAction | null;
  capturingAction: GamepadBindableAction | null;
}): ControllerCalloutDescriptor[] {
  const { bindings, profile, liveInput, highlightedAction, capturingAction } = options;
  const labels = getHardwareButtonNames(profile);
  const pressedSet = new Set(liveInput?.pressedButtonIndices ?? []);
  const dpadActive = Boolean(
    liveInput?.dpad.up ||
      liveInput?.dpad.down ||
      liveInput?.dpad.left ||
      liveInput?.dpad.right ||
      pressedSet.has(12) ||
      pressedSet.has(13) ||
      pressedSet.has(14) ||
      pressedSet.has(15)
  );
  const leftStickActive = Boolean(
    pressedSet.has(10) ||
      (liveInput && (Math.abs(liveInput.leftStick.x) > 0.25 || Math.abs(liveInput.leftStick.y) > 0.25))
  );
  const rightStickActive = Boolean(
    pressedSet.has(11) ||
      (liveInput &&
        (Math.abs(liveInput.rightStick.x) > 0.25 || Math.abs(liveInput.rightStick.y) > 0.25))
  );
  const ltPressed = Boolean(pressedSet.has(6) || (liveInput && liveInput.triggers.lt > 0.2));
  const rtPressed = Boolean(pressedSet.has(7) || (liveInput && liveInput.triggers.rt > 0.2));

  const targetAction = capturingAction ?? highlightedAction;

  const makeEntry = (
    cfg: Omit<
      ControllerCalloutDescriptor,
      'hardwareLabel' | 'boundAction' | 'actionLabel' | 'isHighlighted' | 'isCapturing'
    > & { fallbackActionLabel?: string }
  ): ControllerCalloutDescriptor => {
    const boundAction = findActionBoundToButton(bindings, cfg.buttonIndex);
    const actionLabel = boundAction
      ? getShortActionLabel(boundAction, bindings)
      : cfg.fallbackActionLabel ?? 'Unassigned';
    const isCapturing = Boolean(capturingAction && boundAction === capturingAction);
    const isHighlighted = Boolean(
      cfg.isPressed || isCapturing || (targetAction && boundAction === targetAction)
    );
    return {
      id: cfg.id,
      zone: cfg.zone,
      buttonIndex: cfg.buttonIndex,
      hardwareLabel: labels[cfg.id],
      secondaryHint: cfg.secondaryHint,
      boundAction,
      actionLabel,
      isPressed: cfg.isPressed,
      isHighlighted,
      isCapturing,
      anchorX: cfg.anchorX,
      anchorY: cfg.anchorY,
      calloutX: cfg.calloutX,
      calloutY: cfg.calloutY,
      elbowPoints: cfg.elbowPoints,
    };
  };

  return [
    // Left rail (4 spacious slots aligned cleanly with left-side controls)
    makeEntry({
      id: 'lt',
      zone: 'left',
      buttonIndex: 6,
      isPressed: ltPressed,
      fallbackActionLabel: 'Analog Trigger (Unused)',
      anchorX: 344,
      anchorY: 108,
      calloutX: 224,
      calloutY: 110,
    }),
    makeEntry({
      id: 'lb',
      zone: 'left',
      buttonIndex: 4,
      isPressed: pressedSet.has(4),
      anchorX: 334,
      anchorY: 152,
      calloutX: 224,
      calloutY: 188,
      elbowPoints: [[274, 188], [296, 152]],
    }),
    makeEntry({
      id: 'leftStick',
      zone: 'left',
      buttonIndex: 10,
      isPressed: leftStickActive,
      fallbackActionLabel: 'Move Focus (Stick)',
      secondaryHint: 'Move Focus · L3 Click',
      anchorX: 356,
      anchorY: 224,
      calloutX: 224,
      calloutY: 276,
      elbowPoints: [[276, 276], [308, 224]],
    }),
    makeEntry({
      id: 'dpad',
      zone: 'left',
      buttonIndex: null,
      isPressed: dpadActive,
      fallbackActionLabel: 'Navigate Focus (D-Pad)',
      anchorX: 410,
      anchorY: 306,
      calloutX: 224,
      calloutY: 372,
      elbowPoints: [[286, 372], [344, 306]],
    }),

    // Top center bar (View, Guide, Menu pointing cleanly into center valley)
    makeEntry({
      id: 'view',
      zone: 'top',
      buttonIndex: 8,
      isPressed: pressedSet.has(8),
      anchorX: 438,
      anchorY: 222,
      calloutX: 314,
      calloutY: 56,
      elbowPoints: [[314, 92], [438, 128]],
    }),
    makeEntry({
      id: 'guide',
      zone: 'top',
      buttonIndex: 16,
      isPressed: pressedSet.has(16),
      anchorX: 480,
      anchorY: 186,
      calloutX: 480,
      calloutY: 56,
    }),
    makeEntry({
      id: 'menu',
      zone: 'top',
      buttonIndex: 9,
      isPressed: pressedSet.has(9),
      anchorX: 522,
      anchorY: 222,
      calloutX: 646,
      calloutY: 56,
      elbowPoints: [[646, 92], [522, 128]],
    }),

    // Right rail (7 slots aligned cleanly without crossing leader lines)
    makeEntry({
      id: 'rt',
      zone: 'right',
      buttonIndex: 7,
      isPressed: rtPressed,
      fallbackActionLabel: 'Analog Trigger (Unused)',
      anchorX: 616,
      anchorY: 108,
      calloutX: 736,
      calloutY: 100,
    }),
    makeEntry({
      id: 'rb',
      zone: 'right',
      buttonIndex: 5,
      isPressed: pressedSet.has(5),
      anchorX: 626,
      anchorY: 152,
      calloutX: 736,
      calloutY: 162,
      elbowPoints: [[692, 162], [668, 152]],
    }),
    makeEntry({
      id: 'y',
      zone: 'right',
      buttonIndex: 3,
      isPressed: pressedSet.has(3),
      anchorX: 604,
      anchorY: 194,
      calloutX: 736,
      calloutY: 224,
      elbowPoints: [[692, 224], [652, 194]],
    }),
    makeEntry({
      id: 'b',
      zone: 'right',
      buttonIndex: 1,
      isPressed: pressedSet.has(1),
      anchorX: 632,
      anchorY: 224,
      calloutX: 736,
      calloutY: 286,
      elbowPoints: [[692, 286], [666, 224]],
    }),
    makeEntry({
      id: 'x',
      zone: 'right',
      buttonIndex: 2,
      isPressed: pressedSet.has(2),
      anchorX: 576,
      anchorY: 224,
      calloutX: 736,
      calloutY: 348,
      elbowPoints: [[692, 348], [608, 348], [576, 250]],
    }),
    makeEntry({
      id: 'a',
      zone: 'right',
      buttonIndex: 0,
      isPressed: pressedSet.has(0),
      anchorX: 604,
      anchorY: 254,
      calloutX: 736,
      calloutY: 410,
      elbowPoints: [[692, 410], [604, 410]],
    }),
    makeEntry({
      id: 'rightStick',
      zone: 'right',
      buttonIndex: 11,
      isPressed: rightStickActive,
      fallbackActionLabel: bindings.enableRightStickScroll
        ? 'Scroll Chat / Page'
        : 'Right Stick Scroll Off',
      secondaryHint: bindings.enableRightStickScroll ? 'Scroll · R3 Click' : 'R3 Click',
      anchorX: 550,
      anchorY: 306,
      calloutX: 736,
      calloutY: 472,
      elbowPoints: [[692, 472], [550, 472]],
    }),
  ];
}

export function formatLivePressedSummary(
  callouts: ReadonlyArray<ControllerCalloutDescriptor>
): string | null {
  const active = callouts.filter((c) => c.isPressed);
  if (active.length === 0) return null;
  return active
    .map((c) => (c.boundAction ? `${c.hardwareLabel} (${c.actionLabel})` : c.hardwareLabel))
    .join('  +  ');
}
