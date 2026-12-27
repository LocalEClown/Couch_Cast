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

/**
 * Hardware button index layout profiles for cross-platform & Linux gamepads.
 */
export type GamepadMappingProfile =
  | 'auto'
  | 'standard'
  | 'linux-hid'
  | 'linux-xpad'
  | 'playstation-raw'
  | 'nintendo-raw'
  | 'dinput-raw';

export type ResolvedGamepadMappingProfile = Exclude<GamepadMappingProfile, 'auto'>;

export type VolumeStepPercent = 1 | 5 | 10 | 20;

export const VOLUME_STEP_OPTIONS: ReadonlyArray<VolumeStepPercent> = [1, 5, 10, 20];

export type KeyPromptStyle = 'universal' | 'xbox' | 'playstation' | 'switch';

export const KEY_PROMPT_STYLE_OPTIONS: ReadonlyArray<{
  value: KeyPromptStyle;
  label: string;
  shortLabel: string;
}> = [
  { value: 'universal', label: 'Universal Keys', shortLabel: 'Universal' },
  { value: 'xbox', label: 'Xbox (A / B / X / Y · LB / RB)', shortLabel: 'Xbox' },
  { value: 'playstation', label: 'PlayStation (✕ / ○ / □ / △ · L1 / R1)', shortLabel: 'PlayStation' },
  { value: 'switch', label: 'Nintendo Switch (B / A / Y / X · L / R)', shortLabel: 'Switch' },
];

export interface GamepadBindingsConfig {
  buttons: Record<GamepadBindableAction, number | null>;
  enableRightStickScroll: boolean;
  bumperSwitchFollowedLive?: boolean;
  mappingProfile?: GamepadMappingProfile;
  volumeStepPercent?: VolumeStepPercent;
  showKeyPrompts?: boolean;
  keyPromptStyle?: KeyPromptStyle;
  keyPromptColored?: boolean;
}

export interface GamepadBindingDescriptor {
  action: GamepadBindableAction;
  label: string;
  description: string;
}

export const GAMEPAD_MAPPING_PROFILE_OPTIONS: ReadonlyArray<{
  value: GamepadMappingProfile;
  label: string;
  description: string;
}> = [
  {
    value: 'auto',
    label: 'Auto-Detect (Recommended)',
    description: 'Automatically fixes Linux Bluetooth / HID and USB controller button layouts',
  },
  {
    value: 'standard',
    label: 'Standard (W3C / XInput)',
    description: 'A=0, B=1, X=2, Y=3, LB=4, RB=5, LT=6, RT=7',
  },
  {
    value: 'linux-hid',
    label: 'Linux Bluetooth Xbox / 8BitDo (HID)',
    description: 'Fixes shifted X=3, Y=4, LB=6, RB=7 on Linux Bluetooth & generic HID drivers',
  },
  {
    value: 'linux-xpad',
    label: 'Linux Wired Xbox (xpad 11-button)',
    description: 'Maps 11-button Linux xpad layout with View=6, Menu=7, L3=9, R3=10',
  },
  {
    value: 'playstation-raw',
    label: 'PlayStation DualSense / DualShock (Linux Raw)',
    description: 'Fixes swapped Square/Triangle and Options/L3/R3 on raw Sony HID',
  },
  {
    value: 'nintendo-raw',
    label: 'Nintendo Switch Pro / Joy-Con (Linux Raw)',
    description: 'Maps Nintendo A/B/X/Y confirm/back positions and Plus/Minus',
  },
];

export const GAMEPAD_BINDING_DESCRIPTORS: ReadonlyArray<GamepadBindingDescriptor> = [
  {
    action: 'confirm',
    label: 'Select / Confirm (Hold on Channel for VODs & Info)',
    description: 'Activate the focused button or stream (hold on any channel to open info & VODs)',
  },
  {
    action: 'back',
    label: 'Back / Minimize to Mini Player',
    description: 'Close menus or minimize fullscreen stream into the corner mini-player',
  },
  {
    action: 'actionX',
    label: 'Focus Sidebar / Mute Audio in Player',
    description: 'Jump focus to the left channel sidebar (or mute/unmute audio in fullscreen player)',
  },
  {
    action: 'actionY',
    label: 'Select Mini Player / Cycle Chat Layout',
    description: 'Focus the corner mini-player from Browse/Followed, or cycle chat mode in fullscreen',
  },
  {
    action: 'bumperLeft',
    label: 'Previous Top Tab (Optional: Prev Followed Live)',
    description:
      'Switch left across Followed, Browse, Search, Profile, and Settings (and previous followed live stream if enabled above)',
  },
  {
    action: 'bumperRight',
    label: 'Next Top Tab (Optional: Next Followed Live)',
    description:
      'Switch right across Followed, Browse, Search, Profile, and Settings (and next followed live stream if enabled above)',
  },
  {
    action: 'menu',
    label: 'Toggle Settings / Player Controls OSD',
    description: 'Open or close Settings, or show/hide player controls while watching',
  },
  {
    action: 'playPause',
    label: 'Play / Pause Stream',
    description: 'Toggle video playback while watching a stream',
  },
  {
    action: 'volumeUp',
    label: 'Volume Up',
    description: 'Raise stream audio volume by the configured step % (1%, 5%, 10%, or 20%)',
  },
  {
    action: 'volumeDown',
    label: 'Volume Down',
    description: 'Lower stream audio volume by the configured step % (1%, 5%, 10%, or 20%)',
  },
  {
    action: 'toggleChatLayout',
    label: 'Move & Resize Chat Overlay',
    description: 'Enter or exit D-Pad move/resize mode for the chat overlay box',
  },
  {
    action: 'toggleQuality',
    label: 'Video Quality Menu',
    description: 'Open or close the stream resolution selector in the player',
  },
  {
    action: 'scrollUp',
    label: 'Scroll Up (Chat / Page)',
    description: 'Optional button shortcut to scroll chat or the active page upward',
  },
  {
    action: 'scrollDown',
    label: 'Scroll Down (Chat / Page)',
    description: 'Optional button shortcut to scroll chat or the active page downward',
  },
];

export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindingsConfig = {
  buttons: {
    confirm: 0, // A / Cross
    back: 1, // B / Circle
    actionX: 2, // X / Square
    actionY: 3, // Y / Triangle
    bumperLeft: 4, // LB / L1
    bumperRight: 5, // RB / R1
    menu: 8, // View / Share
    playPause: 9, // Menu / Options
    volumeUp: 7, // RT / R2
    volumeDown: 6, // LT / L2
    toggleChatLayout: null,
    toggleQuality: null,
    scrollUp: null,
    scrollDown: null,
  },
  enableRightStickScroll: true,
  bumperSwitchFollowedLive: false,
  mappingProfile: 'auto',
  volumeStepPercent: 5,
  showKeyPrompts: true,
  keyPromptStyle: 'xbox',
  keyPromptColored: true,
};

const STANDARD_BUTTON_LABELS: Record<number, string> = {
  0: 'A / Cross',
  1: 'B / Circle',
  2: 'X / Square',
  3: 'Y / Triangle',
  4: 'LB / L1',
  5: 'RB / R1',
  6: 'LT / L2',
  7: 'RT / R2',
  8: 'View / Select',
  9: 'Menu / Start',
  10: 'L3 (Left Stick)',
  11: 'R3 (Right Stick)',
  12: 'D-Pad Up',
  13: 'D-Pad Down',
  14: 'D-Pad Left',
  15: 'D-Pad Right',
  16: 'Guide / Home',
};

export const COMMON_GAMEPAD_BUTTON_OPTIONS: ReadonlyArray<{ index: number; label: string }> =
  Object.entries(STANDARD_BUTTON_LABELS).map(([idx, label]) => ({
    index: Number(idx),
    label: `${label} (Button ${idx})`,
  }));

export function formatGamepadButtonLabel(index: number | null | undefined): string {
  if (index === null || index === undefined || !Number.isInteger(index) || index < 0) {
    return 'Unassigned';
  }
  return STANDARD_BUTTON_LABELS[index] ?? `Button ${index}`;
}

export interface KeyPromptVisual {
  label: string;
  shape: 'circle' | 'pill';
  colorClass: string;
  universalDotPosition?: 'bottom' | 'right' | 'left' | 'top';
}

export function formatKeyPromptVisual(
  buttonIndex: number | null | undefined,
  style: KeyPromptStyle = 'xbox',
  colored = true
): KeyPromptVisual | null {
  if (buttonIndex === null || buttonIndex === undefined || !Number.isInteger(buttonIndex) || buttonIndex < 0) {
    return null;
  }

  const monoCircle = 'bg-[#1A202E] border-white/30 text-slate-100';
  const monoPill = 'bg-[#1A202E] border-white/30 text-slate-100';

  // Face buttons 0..3
  if (buttonIndex >= 0 && buttonIndex <= 3) {
    if (style === 'playstation') {
      const psMap: Record<number, { label: string; color: string }> = {
        0: { label: '✕', color: 'bg-sky-500/25 border-sky-400/75 text-sky-200' },
        1: { label: '○', color: 'bg-rose-500/25 border-rose-400/75 text-rose-200' },
        2: { label: '□', color: 'bg-fuchsia-500/25 border-fuchsia-400/75 text-fuchsia-200' },
        3: { label: '△', color: 'bg-emerald-500/25 border-emerald-400/75 text-emerald-200' },
      };
      const entry = psMap[buttonIndex];
      return {
        label: entry.label,
        shape: 'circle',
        colorClass: colored ? entry.color : monoCircle,
      };
    }

    if (style === 'switch') {
      // Nintendo Switch physical labels at South/East/West/North positions
      const swMap: Record<number, { label: string; color: string }> = {
        0: { label: 'B', color: 'bg-amber-500/25 border-amber-400/75 text-amber-200' },
        1: { label: 'A', color: 'bg-rose-500/25 border-rose-400/75 text-rose-200' },
        2: { label: 'Y', color: 'bg-emerald-500/25 border-emerald-400/75 text-emerald-200' },
        3: { label: 'X', color: 'bg-sky-500/25 border-sky-400/75 text-sky-200' },
      };
      const entry = swMap[buttonIndex];
      return {
        label: entry.label,
        shape: 'circle',
        colorClass: colored ? entry.color : monoCircle,
      };
    }

    if (style === 'universal') {
      const uniMap: Record<
        number,
        {
          label: string;
          pos: 'bottom' | 'right' | 'left' | 'top';
          color: string;
        }
      > = {
        0: {
          label: '▼',
          pos: 'bottom',
          color: 'bg-emerald-500/25 border-emerald-400/75 text-emerald-200',
        },
        1: {
          label: '▶',
          pos: 'right',
          color: 'bg-rose-500/25 border-rose-400/75 text-rose-200',
        },
        2: {
          label: '◀',
          pos: 'left',
          color: 'bg-sky-500/25 border-sky-400/75 text-sky-200',
        },
        3: {
          label: '▲',
          pos: 'top',
          color: 'bg-amber-500/25 border-amber-400/75 text-amber-200',
        },
      };
      const entry = uniMap[buttonIndex];
      return {
        label: entry.label,
        shape: 'circle',
        colorClass: colored ? entry.color : monoCircle,
        universalDotPosition: entry.pos,
      };
    }

    // Default: Xbox
    const xbMap: Record<number, { label: string; color: string }> = {
      0: { label: 'A', color: 'bg-emerald-500/25 border-emerald-400/80 text-emerald-200' },
      1: { label: 'B', color: 'bg-rose-500/25 border-rose-400/80 text-rose-200' },
      2: { label: 'X', color: 'bg-sky-500/25 border-sky-400/80 text-sky-200' },
      3: { label: 'Y', color: 'bg-amber-500/25 border-amber-400/80 text-amber-200' },
    };
    const entry = xbMap[buttonIndex];
    return {
      label: entry.label,
      shape: 'circle',
      colorClass: colored ? entry.color : monoCircle,
    };
  }

  // Shoulder bumpers & triggers 4..7
  if (buttonIndex >= 4 && buttonIndex <= 7) {
    const labelByStyle: Record<KeyPromptStyle, Record<number, string>> = {
      universal: { 4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2' },
      xbox: { 4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT' },
      playstation: { 4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2' },
      switch: { 4: 'L', 5: 'R', 6: 'ZL', 7: 'ZR' },
    };
    return {
      label: labelByStyle[style][buttonIndex] ?? `B${buttonIndex}`,
      shape: 'pill',
      colorClass: colored
        ? 'bg-[#7C5CFF]/25 border-[#A78BFA]/70 text-[#E9D5FF]'
        : monoPill,
    };
  }

  // Center & thumbstick & D-Pad buttons 8..16
  const miscLabels: Record<KeyPromptStyle, Record<number, string>> = {
    universal: {
      8: 'SEL',
      9: 'MENU',
      10: 'L3',
      11: 'R3',
      12: '↑',
      13: '↓',
      14: '←',
      15: '→',
      16: 'HOME',
    },
    xbox: {
      8: 'VIEW',
      9: 'MENU',
      10: 'LS',
      11: 'RS',
      12: '↑',
      13: '↓',
      14: '←',
      15: '→',
      16: 'XBOX',
    },
    playstation: {
      8: 'SHARE',
      9: 'OPT',
      10: 'L3',
      11: 'R3',
      12: '↑',
      13: '↓',
      14: '←',
      15: '→',
      16: 'PS',
    },
    switch: {
      8: '−',
      9: '+',
      10: 'LS',
      11: 'RS',
      12: '↑',
      13: '↓',
      14: '←',
      15: '→',
      16: 'HOME',
    },
  };

  return {
    label: miscLabels[style][buttonIndex] ?? `B${buttonIndex}`,
    shape: 'pill',
    colorClass: colored
      ? 'bg-[#7C5CFF]/25 border-[#A78BFA]/70 text-[#E9D5FF]'
      : monoPill,
  };
}

export function getDefaultGamepadBindings(): GamepadBindingsConfig {
  return {
    buttons: { ...DEFAULT_GAMEPAD_BINDINGS.buttons },
    enableRightStickScroll: DEFAULT_GAMEPAD_BINDINGS.enableRightStickScroll,
    bumperSwitchFollowedLive: DEFAULT_GAMEPAD_BINDINGS.bumperSwitchFollowedLive,
    mappingProfile: DEFAULT_GAMEPAD_BINDINGS.mappingProfile,
    volumeStepPercent: DEFAULT_GAMEPAD_BINDINGS.volumeStepPercent,
    showKeyPrompts: DEFAULT_GAMEPAD_BINDINGS.showKeyPrompts,
    keyPromptStyle: DEFAULT_GAMEPAD_BINDINGS.keyPromptStyle,
    keyPromptColored: DEFAULT_GAMEPAD_BINDINGS.keyPromptColored,
  };
}

const VALID_MAPPING_PROFILES: ReadonlySet<GamepadMappingProfile> = new Set([
  'auto',
  'standard',
  'linux-hid',
  'linux-xpad',
  'playstation-raw',
  'nintendo-raw',
  'dinput-raw',
]);

export function formatGamepadMappingProfileLabel(
  profile: ResolvedGamepadMappingProfile | null | undefined
): string {
  switch (profile) {
    case 'linux-hid':
      return 'Linux Bluetooth / HID';
    case 'linux-xpad':
      return 'Linux Wired xpad';
    case 'playstation-raw':
      return 'PlayStation Raw HID';
    case 'nintendo-raw':
      return 'Nintendo Switch Raw HID';
    case 'dinput-raw':
      return 'DirectInput / Generic USB';
    case 'standard':
      return 'Standard W3C';
    default:
      return 'Standard';
  }
}

const VALID_VOLUME_STEPS: ReadonlySet<VolumeStepPercent> = new Set([1, 5, 10, 20]);
const VALID_KEY_PROMPT_STYLES: ReadonlySet<KeyPromptStyle> = new Set([
  'universal',
  'xbox',
  'playstation',
  'switch',
]);

export function sanitizeVolumeStepPercent(raw: unknown): VolumeStepPercent {
  const num = Number(raw);
  if (VALID_VOLUME_STEPS.has(num as VolumeStepPercent)) {
    return num as VolumeStepPercent;
  }
  return 5;
}

export function sanitizeKeyPromptStyle(raw: unknown): KeyPromptStyle {
  if (typeof raw === 'string' && VALID_KEY_PROMPT_STYLES.has(raw as KeyPromptStyle)) {
    return raw as KeyPromptStyle;
  }
  return 'xbox';
}

export function applyVolumeStep(
  currentVolume: number,
  isMuted: boolean,
  direction: 1 | -1,
  stepPercent: VolumeStepPercent = 5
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

export function sanitizeGamepadBindings(raw: unknown): GamepadBindingsConfig {
  const defaults = getDefaultGamepadBindings();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const obj = raw as Record<string, unknown>;
  const rawButtons =
    obj.buttons && typeof obj.buttons === 'object'
      ? (obj.buttons as Record<string, unknown>)
      : null;

  const buttons = { ...defaults.buttons };
  if (rawButtons) {
    for (const desc of GAMEPAD_BINDING_DESCRIPTORS) {
      const val = rawButtons[desc.action];
      if (val === null) {
        // If volumeUp/volumeDown were never customized (saved as null from older default), upgrade them to RT(7)/LT(6) unless 6/7 are already taken
        if (
          (desc.action === 'volumeUp' || desc.action === 'volumeDown') &&
          rawButtons.volumeUp === null &&
          rawButtons.volumeDown === null
        ) {
          buttons[desc.action] = defaults.buttons[desc.action];
        } else {
          buttons[desc.action] = null;
        }
      } else if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 31) {
        buttons[desc.action] = val;
      }
    }
  }

  const rawProfile = obj.mappingProfile;
  const mappingProfile: GamepadMappingProfile =
    typeof rawProfile === 'string' &&
    VALID_MAPPING_PROFILES.has(rawProfile as GamepadMappingProfile)
      ? (rawProfile as GamepadMappingProfile)
      : 'auto';

  return {
    buttons,
    enableRightStickScroll:
      typeof obj.enableRightStickScroll === 'boolean'
        ? obj.enableRightStickScroll
        : defaults.enableRightStickScroll,
    bumperSwitchFollowedLive:
      typeof obj.bumperSwitchFollowedLive === 'boolean'
        ? obj.bumperSwitchFollowedLive
        : defaults.bumperSwitchFollowedLive,
    mappingProfile,
    volumeStepPercent: sanitizeVolumeStepPercent(obj.volumeStepPercent),
    showKeyPrompts:
      typeof obj.showKeyPrompts === 'boolean'
        ? obj.showKeyPrompts
        : defaults.showKeyPrompts,
    keyPromptStyle: sanitizeKeyPromptStyle(obj.keyPromptStyle),
    keyPromptColored:
      typeof obj.keyPromptColored === 'boolean'
        ? obj.keyPromptColored
        : defaults.keyPromptColored,
  };
}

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

export interface SelectNextBumperChannelInput<T extends { login: string; isLive?: boolean }> {
  enabled: boolean;
  currentLogin: string;
  followedChannels: ReadonlyArray<T>;
  delta: -1 | 1;
}

/**
 * Selects the next live followed channel when LB/RB fullscreen stream switching
 * is explicitly enabled. Returns null when disabled, when no other live followed
 * channel exists, and NEVER falls back to unfollowed directory channels.
 */
export function selectNextBumperChannel<T extends { login: string; isLive?: boolean }>({
  enabled,
  currentLogin,
  followedChannels,
  delta,
}: SelectNextBumperChannelInput<T>): T | null {
  if (!enabled) return null;

  const seen = new Set<string>();
  const liveFollowed: T[] = [];
  for (const ch of followedChannels) {
    if (ch.isLive === false) continue;
    const key = ch.login.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    liveFollowed.push(ch);
  }

  if (liveFollowed.length === 0) return null;

  const normalizedCurrent = currentLogin.trim().toLowerCase();
  const currentIdx = liveFollowed.findIndex(
    (ch) => ch.login.trim().toLowerCase() === normalizedCurrent
  );

  if (currentIdx >= 0) {
    if (liveFollowed.length <= 1) return null;
    const nextIdx = (currentIdx + delta + liveFollowed.length) % liveFollowed.length;
    return liveFollowed[nextIdx];
  }

  // Currently watching an unfollowed or offline stream: jump into the followed live list
  return delta > 0 ? liveFollowed[0] : liveFollowed[liveFollowed.length - 1];
}

export interface KeyboardVolumeShortcutEventLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/**
 * Matches Ctrl+ArrowUp (volume up) and Ctrl+ArrowDown (volume down) without
 * intercepting plain arrows or Alt/Meta combinations.
 */
export function resolveKeyboardVolumeDirection(
  event: KeyboardVolumeShortcutEventLike
): 1 | -1 | null {
  if (!event.ctrlKey || event.altKey || event.metaKey) {
    return null;
  }
  if (event.key === 'ArrowUp') return 1;
  if (event.key === 'ArrowDown') return -1;
  return null;
}

