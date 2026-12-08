export type GamepadBindableAction =
  | 'confirm'
  | 'back'
  | 'bumperLeft'
  | 'bumperRight'
  | 'actionX'
  | 'actionY'
  | 'menu'
  | 'playPause'
  | 'volumeUp'
  | 'volumeDown'
  | 'toggleChatLayout'
  | 'toggleQuality'
  | 'scrollUp'
  | 'scrollDown';

export type VolumeStepPercent = 1 | 5 | 10 | 20;

export const VOLUME_STEP_OPTIONS: ReadonlyArray<VolumeStepPercent> = [1, 5, 10, 20];

export type GamepadMappingProfile =
  | 'auto'
  | 'standard'
  | 'linux-hid'
  | 'linux-xpad'
  | 'playstation-raw'
  | 'nintendo-raw';

export type ResolvedGamepadMappingProfile = Exclude<GamepadMappingProfile, 'auto'>;

export interface GamepadBindingsConfig {
  buttons: Record<GamepadBindableAction, number | null>;
  enableRightStickScroll: boolean;
  mappingProfile?: GamepadMappingProfile;
  volumeStepPercent?: VolumeStepPercent;
}

export const GAMEPAD_MAPPING_PROFILE_OPTIONS: ReadonlyArray<{
  value: GamepadMappingProfile;
  label: string;
}> = [
  { value: 'auto', label: 'Auto-Detect (Recommended)' },
  { value: 'standard', label: 'Standard (W3C / Steam Input)' },
  { value: 'linux-hid', label: 'Linux Bluetooth / HID (Xbox / 8BitDo)' },
  { value: 'linux-xpad', label: 'Linux Wired USB (xpad 11-btn)' },
  { value: 'playstation-raw', label: 'PlayStation Raw (DualShock / DualSense)' },
  { value: 'nintendo-raw', label: 'Nintendo Raw (Switch Pro / Joy-Con)' },
];

const VALID_MAPPING_PROFILES = new Set<GamepadMappingProfile>(
  GAMEPAD_MAPPING_PROFILE_OPTIONS.map((o) => o.value)
);

const VALID_VOLUME_STEPS = new Set<VolumeStepPercent>(VOLUME_STEP_OPTIONS);

export function sanitizeVolumeStepPercent(raw: unknown): VolumeStepPercent {
  if (typeof raw === 'number' && VALID_VOLUME_STEPS.has(raw as VolumeStepPercent)) {
    return raw as VolumeStepPercent;
  }
  return 5;
}

export function applyVolumeStep(
  currentVolume: number,
  isMuted: boolean,
  direction: 1 | -1,
  stepPercent: unknown = 5
): { volume: number; isMuted: boolean } {
  const step = sanitizeVolumeStepPercent(stepPercent);
  const safeBase = Number.isFinite(currentVolume)
    ? Math.max(0, Math.min(100, Math.round(currentVolume)))
    : 80;
  const effectiveCurrent = isMuted ? 0 : safeBase;
  const nextVolume = Math.max(0, Math.min(100, effectiveCurrent + direction * step));
  return {
    volume: nextVolume,
    isMuted: nextVolume === 0,
  };
}

export function formatGamepadMappingProfileLabel(
  profile: GamepadMappingProfile | null | undefined
): string {
  switch (profile) {
    case 'standard':
      return 'Standard (W3C)';
    case 'linux-hid':
      return 'Linux Bluetooth / HID';
    case 'linux-xpad':
      return 'Linux Wired USB (xpad)';
    case 'playstation-raw':
      return 'PlayStation Raw';
    case 'nintendo-raw':
      return 'Nintendo Raw';
    case 'auto':
      return 'Auto-Detect';
    default:
      return 'Auto-Detect';
  }
}

export interface GamepadBindingDescriptor {
  action: GamepadBindableAction;
  label: string;
  description: string;
  category: 'navigation' | 'player';
}

export const GAMEPAD_BINDING_DESCRIPTORS: ReadonlyArray<GamepadBindingDescriptor> = [
  {
    action: 'confirm',
    label: 'Select / Confirm',
    description: 'Open focused stream, toggle options, or hold on a card for channel info.',
    category: 'navigation',
  },
  {
    action: 'back',
    label: 'Back / Mini Player',
    description: 'Close menus, leave fullscreen into PiP, or return to the header.',
    category: 'navigation',
  },
  {
    action: 'bumperLeft',
    label: 'Previous Top Tab / Stream',
    description:
      'Switch left across Followed, Browse, Search, Profile, and Settings (or previous live stream).',
    category: 'navigation',
  },
  {
    action: 'bumperRight',
    label: 'Next Top Tab / Stream',
    description:
      'Switch right across Followed, Browse, Search, Profile, and Settings (or next live stream).',
    category: 'navigation',
  },
  {
    action: 'actionX',
    label: 'Focus Sidebar / Mute Audio',
    description: 'Jump to the left channel sidebar while browsing, or mute/unmute in player.',
    category: 'navigation',
  },
  {
    action: 'actionY',
    label: 'Mini Player / Cycle Chat Mode',
    description: 'Focus the floating mini player while browsing, or cycle chat mode in player.',
    category: 'navigation',
  },
  {
    action: 'menu',
    label: 'Settings / Player Controls',
    description: 'Toggle Settings while browsing, or show/hide player controls while watching.',
    category: 'navigation',
  },
  {
    action: 'playPause',
    label: 'Play / Pause Stream',
    description: 'Dedicated shortcut to pause or resume playback at any time.',
    category: 'player',
  },
  {
    action: 'volumeUp',
    label: 'Volume Up',
    description: 'Raise stream audio volume by the configured step (1%, 5%, 10%, or 20%).',
    category: 'player',
  },
  {
    action: 'volumeDown',
    label: 'Volume Down',
    description: 'Lower stream audio volume by the configured step (1%, 5%, 10%, or 20%).',
    category: 'player',
  },
  {
    action: 'toggleChatLayout',
    label: 'Move & Resize Chat Overlay',
    description: 'Jump directly into moving and resizing the chat overlay while watching.',
    category: 'player',
  },
  {
    action: 'toggleQuality',
    label: 'Video Quality Menu',
    description: 'Open or close the stream resolution picker while watching.',
    category: 'player',
  },
  {
    action: 'scrollUp',
    label: 'Scroll Chat / Page Up',
    description: 'Optional button shortcut to scroll chat history or pages upward.',
    category: 'player',
  },
  {
    action: 'scrollDown',
    label: 'Scroll Chat / Page Down',
    description: 'Optional button shortcut to scroll chat history or pages downward.',
    category: 'player',
  },
];

export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindingsConfig = {
  buttons: {
    confirm: 0,
    back: 1,
    actionX: 2,
    actionY: 3,
    bumperLeft: 4,
    bumperRight: 5,
    menu: 9,
    playPause: null,
    volumeUp: null,
    volumeDown: null,
    toggleChatLayout: null,
    toggleQuality: null,
    scrollUp: null,
    scrollDown: null,
  },
  enableRightStickScroll: true,
  mappingProfile: 'auto',
  volumeStepPercent: 5,
};

export const COMMON_GAMEPAD_BUTTON_OPTIONS: ReadonlyArray<{ index: number; label: string }> = [
  { index: 0, label: 'A / Cross (0)' },
  { index: 1, label: 'B / Circle (1)' },
  { index: 2, label: 'X / Square (2)' },
  { index: 3, label: 'Y / Triangle (3)' },
  { index: 4, label: 'LB / L1 (4)' },
  { index: 5, label: 'RB / R1 (5)' },
  { index: 6, label: 'LT / L2 (6)' },
  { index: 7, label: 'RT / R2 (7)' },
  { index: 8, label: 'View / Share (8)' },
  { index: 9, label: 'Menu / Options (9)' },
  { index: 10, label: 'L3 Stick Click (10)' },
  { index: 11, label: 'R3 Stick Click (11)' },
  { index: 16, label: 'Guide / Home (16)' },
];

const SHORT_BUTTON_NAMES: Record<number, string> = {
  0: 'A / Cross',
  1: 'B / Circle',
  2: 'X / Square',
  3: 'Y / Triangle',
  4: 'LB / L1',
  5: 'RB / R1',
  6: 'LT / L2',
  7: 'RT / R2',
  8: 'View / Share',
  9: 'Menu / Options',
  10: 'L3',
  11: 'R3',
  12: 'D-Pad Up',
  13: 'D-Pad Down',
  14: 'D-Pad Left',
  15: 'D-Pad Right',
  16: 'Guide / Home',
  17: 'Share / Capture',
};

export function formatGamepadButtonLabel(buttonIndex: number | null | undefined): string {
  if (typeof buttonIndex !== 'number' || !Number.isInteger(buttonIndex) || buttonIndex < 0) {
    return 'Unassigned';
  }
  return SHORT_BUTTON_NAMES[buttonIndex] ?? `Button ${buttonIndex}`;
}

export function getDefaultGamepadBindings(): GamepadBindingsConfig {
  return {
    buttons: { ...DEFAULT_GAMEPAD_BINDINGS.buttons },
    enableRightStickScroll: DEFAULT_GAMEPAD_BINDINGS.enableRightStickScroll,
    mappingProfile: 'auto',
    volumeStepPercent: DEFAULT_GAMEPAD_BINDINGS.volumeStepPercent ?? 5,
  };
}

export function sanitizeGamepadBindings(raw: unknown): GamepadBindingsConfig {
  const defaults = getDefaultGamepadBindings();
  if (!raw || typeof raw !== 'object') return defaults;
  const rec = raw as Record<string, unknown>;
  const rawButtons =
    rec.buttons && typeof rec.buttons === 'object'
      ? (rec.buttons as Record<string, unknown>)
      : {};

  const buttons = { ...defaults.buttons };
  for (const desc of GAMEPAD_BINDING_DESCRIPTORS) {
    const val = rawButtons[desc.action];
    if (val === null) {
      buttons[desc.action] = null;
    } else if (
      typeof val === 'number' &&
      Number.isInteger(val) &&
      val >= 0 &&
      val <= 31
    ) {
      buttons[desc.action] = val;
    }
  }

  const rawProfile = rec.mappingProfile;
  const mappingProfile: GamepadMappingProfile =
    typeof rawProfile === 'string' && VALID_MAPPING_PROFILES.has(rawProfile as GamepadMappingProfile)
      ? (rawProfile as GamepadMappingProfile)
      : 'auto';

  return {
    buttons,
    enableRightStickScroll:
      typeof rec.enableRightStickScroll === 'boolean'
        ? rec.enableRightStickScroll
        : defaults.enableRightStickScroll,
    mappingProfile,
    volumeStepPercent: sanitizeVolumeStepPercent(rec.volumeStepPercent),
  };
}

/**
 * Assigns a button index to an action, clearing any duplicate binding on another action
 * so each controller button triggers one predictable shortcut.
 */
export function assignGamepadBinding(
  current: GamepadBindingsConfig,
  action: GamepadBindableAction,
  buttonIndex: number | null
): GamepadBindingsConfig {
  const nextButtons = { ...current.buttons };
  if (buttonIndex !== null) {
    for (const key of Object.keys(nextButtons) as GamepadBindableAction[]) {
      if (key !== action && nextButtons[key] === buttonIndex) {
        nextButtons[key] = null;
      }
    }
  }
  nextButtons[action] = buttonIndex;
  return {
    ...current,
    buttons: nextButtons,
  };
}
