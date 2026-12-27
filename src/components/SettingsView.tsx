import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Download,
  Eye,
  Gamepad2,
  LayoutGrid,
  Maximize2,
  MonitorPlay,
  Power,
  RefreshCw,
  RotateCcw,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppUpdateStatus,
  ChatFontSize,
  ChatLayoutMode,
  ChatOverlaySettings,
  LiveAlertsSettings,
  PreviewQuality,
  SidebarSettings,
  VideoPreviewSettings,
  VideoQuality,
} from '../types/twitch';
import { ControllerLayoutDiagram } from './ControllerLayoutDiagram';
import { ControllerMappingWizard } from './ControllerMappingWizard';
import { FlatpakView } from './FlatpakView';
import { KeyPromptBadge } from './KeyPromptBadge';
import { LiveAlertsSettingsSection } from './LiveAlertsSettingsSection';
import { MenuRangeSlider } from './MenuRangeSlider';
import type { GamepadLiveInputSnapshot } from '../utils/gamepadInput';
import {
  applyDurationToAllNotificationRules,
  CHAT_NOTIFICATION_DESCRIPTORS,
  formatNotificationDurationLabel,
  getDefaultChatNotificationSettings,
  getNotificationRule,
  stepNotificationDuration,
  updateNotificationRule,
} from '../utils/chatNotifications';
import {
  clampSidebarWidth,
  clampStreamOffsetPercent,
  MAX_SIDEBAR_WIDTH,
  MAX_STREAM_OFFSET_PCT,
  MIN_SIDEBAR_WIDTH,
  MIN_STREAM_OFFSET_PCT,
} from '../utils/localAccountStorage';
import {
  MAX_OVERLAY_WIDTH_PCT,
  MIN_OVERLAY_WIDTH_PCT,
} from '../utils/chatOverlayGeometry';
import {
  CHAT_DELAY_STEP_SEC,
  clampChatDelaySeconds,
  formatChatDelayLabel,
  MAX_CHAT_DELAY_SEC,
  MIN_CHAT_DELAY_SEC,
} from '../utils/chatDelayQueue';
import {
  assignGamepadBinding,
  COMMON_GAMEPAD_BUTTON_OPTIONS,
  formatGamepadButtonLabel,
  formatGamepadMappingProfileLabel,
  GAMEPAD_BINDING_DESCRIPTORS,
  GAMEPAD_MAPPING_PROFILE_OPTIONS,
  getDefaultGamepadBindings,
  KEY_PROMPT_STYLE_OPTIONS,
  VOLUME_STEP_OPTIONS,
  type GamepadBindableAction,
  type GamepadBindingsConfig,
  type GamepadMappingProfile,
  type KeyPromptStyle,
  type ResolvedGamepadMappingProfile,
} from '../utils/gamepadBindings';

export type PrimarySettingsCategoryId =
  | 'chat-video'
  | 'display-layout'
  | 'controller'
  | 'notifications'
  | 'system';

export type SettingsCategoryId =
  | PrimarySettingsCategoryId
  | 'playback'
  | 'chat'
  | 'sidebar'
  | 'updates'
  | 'danger';

export function normalizeSettingsCategory(
  category?: SettingsCategoryId | null
): PrimarySettingsCategoryId {
  switch (category) {
    case 'chat-video':
    case 'playback':
    case 'chat':
      return 'chat-video';
    case 'display-layout':
    case 'sidebar':
      return 'display-layout';
    case 'controller':
      return 'controller';
    case 'notifications':
      return 'notifications';
    case 'system':
    case 'updates':
    case 'danger':
      return 'system';
    default:
      return 'chat-video';
  }
}

interface SettingsViewProps {
  quality: VideoQuality;
  chatSettings: ChatOverlaySettings;
  videoPreview: VideoPreviewSettings;
  sidebarSettings: SidebarSettings;
  gamepadBindings: GamepadBindingsConfig;
  connectedGamepad: string | null;
  detectedGamepadProfile?: ResolvedGamepadMappingProfile | null;
  liveGamepadInput?: GamepadLiveInputSnapshot | null;
  capturingAction: GamepadBindableAction | null;
  wizardCapturedEvent?: { buttonIndex: number; seq: number } | null;
  hiddenLogins?: string[];
  pinnedLogins?: string[];
  liveAlerts?: LiveAlertsSettings;
  initialCategory?: SettingsCategoryId;
  initialCategoryNonce?: number;
  updateStatus: AppUpdateStatus | null;
  isCheckingUpdates: boolean;
  isInstallingUpdate: boolean;
  isRestartingForUpdate: boolean;
  updateActionError: string | null;
  onChangeQuality: (quality: VideoQuality) => void;
  onUpdateChatSettings: (patch: Partial<ChatOverlaySettings>) => void;
  onUpdateLiveAlerts?: (patch: Partial<LiveAlertsSettings>) => void;
  onWatchChannelLogin?: (login: string) => void;
  onUpdateVideoPreview: (patch: Partial<VideoPreviewSettings>) => void;
  onUpdateSidebarSettings: (patch: Partial<SidebarSettings>) => void;
  onUpdateGamepadBindings: (next: GamepadBindingsConfig) => void;
  onSetCapturingAction: (action: GamepadBindableAction | null) => void;
  onControllerPanelActiveChange?: (active: boolean) => void;
  onControllerMappingWizardChange?: (open: boolean) => void;
  onUnhideChannel?: (login: string) => void;
  onUnhideAllChannels?: () => void;
  onCheckForUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onRestoreBuiltinUpdate: () => Promise<void>;
  onRestartToUpdate: () => Promise<void>;
  onResetDefaults: () => void;
  onDeleteAllSavedInfo: () => Promise<void> | void;
  onRequestQuitApp?: () => void;
  isReloadingEmotes?: boolean;
  emoteReloadStatus?: { ok: boolean; message: string } | null;
  onForceReloadEmotes?: () => Promise<void> | void;
}

const SETTINGS_NAV_ITEMS: Array<{
  id: PrimarySettingsCategoryId;
  label: string;
  icon: typeof MonitorPlay;
}> = [
  { id: 'chat-video', label: 'Chat and video', icon: MonitorPlay },
  { id: 'display-layout', label: 'Display and layout', icon: LayoutGrid },
  { id: 'controller', label: 'Controller and keymapping', icon: Gamepad2 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'system', label: 'System', icon: Settings2 },
];

const GLOBAL_NOTIF_DURATION_PRESETS = [5, 10, 15, 30, 60, 0] as const;

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: '1080p60', label: '1080p60' },
  { value: '1080p30', label: '1080p30' },
  { value: '720p60', label: '720p60' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
];

const PREVIEW_QUALITY_OPTIONS: Array<{ value: PreviewQuality; label: string; hint: string }> = [
  { value: '360p', label: '360p', hint: 'Fast' },
  { value: '480p', label: '480p', hint: 'Sharp' },
];

const CHAT_MODE_OPTIONS: Array<{ value: ChatLayoutMode; label: string }> = [
  { value: 'overlay', label: 'Overlay' },
  { value: 'docked', label: 'Docked' },
  { value: 'fullscreen-docked', label: 'Fullscreen' },
  { value: 'hidden', label: 'Hidden' },
];

export function SettingsView({
  quality,
  chatSettings,
  videoPreview,
  sidebarSettings,
  gamepadBindings,
  connectedGamepad,
  detectedGamepadProfile = null,
  liveGamepadInput = null,
  capturingAction,
  wizardCapturedEvent = null,
  hiddenLogins = [],
  pinnedLogins = [],
  liveAlerts,
  initialCategory,
  initialCategoryNonce = 0,
  updateStatus,
  isCheckingUpdates,
  isInstallingUpdate,
  isRestartingForUpdate,
  updateActionError,
  onChangeQuality,
  onUpdateChatSettings,
  onUpdateLiveAlerts,
  onWatchChannelLogin,
  onUpdateVideoPreview,
  onUpdateSidebarSettings,
  onUpdateGamepadBindings,
  onSetCapturingAction,
  onControllerPanelActiveChange,
  onControllerMappingWizardChange,
  onUnhideChannel,
  onUnhideAllChannels,
  onCheckForUpdates,
  onInstallUpdate,
  onRestoreBuiltinUpdate,
  onRestartToUpdate,
  onResetDefaults,
  onDeleteAllSavedInfo,
  onRequestQuitApp,
  isReloadingEmotes = false,
  emoteReloadStatus = null,
  onForceReloadEmotes,
}: SettingsViewProps) {
  const [activeCategory, setActiveCategory] = useState<PrimarySettingsCategoryId>(
    normalizeSettingsCategory(initialCategory)
  );
  const [hoveredGamepadAction, setHoveredGamepadAction] = useState<GamepadBindableAction | null>(
    null
  );
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isEmulatingMovement, setIsEmulatingMovement] = useState(false);
  const [keyboardBackHeld, setKeyboardBackHeld] = useState(false);
  const [holdBProgressPct, setHoldBProgressPct] = useState(0);
  const [isControllerMapExpanded, setIsControllerMapExpanded] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteSuccess, setDeleteSuccess] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const updatesSectionRef = useRef<HTMLElement>(null);
  const preserveUpdatesFocusTestIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialCategory) {
      setActiveCategory(normalizeSettingsCategory(initialCategory));
    }
  }, [initialCategory, initialCategoryNonce]);

  useEffect(() => {
    if (!isControllerMapExpanded) return undefined;
    const handleCloseExpanded = () => {
      if (isEmulatingMovement) return;
      setIsControllerMapExpanded(false);
    };
    window.addEventListener('couchcast:close-controller-map', handleCloseExpanded);
    return () => {
      window.removeEventListener('couchcast:close-controller-map', handleCloseExpanded);
    };
  }, [isControllerMapExpanded, isEmulatingMovement]);

  const selectCategory = (id: PrimarySettingsCategoryId) => {
    if (capturingAction) {
      onSetCapturingAction(null);
    }
    if (id !== 'controller') {
      if (isWizardOpen) setIsWizardOpen(false);
      if (isEmulatingMovement) setIsEmulatingMovement(false);
      if (isControllerMapExpanded) setIsControllerMapExpanded(false);
    }
    preserveUpdatesFocusTestIdRef.current = null;
    if (typeof window !== 'undefined' && window.scrollY !== 0) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setActiveCategory(id);
  };

  useEffect(() => {
    onControllerPanelActiveChange?.(activeCategory === 'controller' && isEmulatingMovement);
    return () => {
      onControllerPanelActiveChange?.(false);
    };
  }, [activeCategory, isEmulatingMovement, onControllerPanelActiveChange]);

  // Allow holding B (gamepad Back button or keyboard B / Escape / Backspace) for 1 second to toggle off controller movement emulation
  useEffect(() => {
    if (!isEmulatingMovement || activeCategory !== 'controller') {
      setKeyboardBackHeld(false);
      setHoldBProgressPct(0);
      return undefined;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'b' ||
        e.key === 'B' ||
        e.key === 'Escape' ||
        e.key === 'Backspace' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'b' || e.key === 'B' || e.key === 'Escape' || e.key === 'Backspace') {
          setKeyboardBackHeld(true);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'b' || e.key === 'B' || e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        setKeyboardBackHeld(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [isEmulatingMovement, activeCategory]);

  const backBoundIdx = gamepadBindings.buttons.back ?? 1;
  const isGamepadBackPressed = Boolean(
    isEmulatingMovement &&
      liveGamepadInput &&
      (liveGamepadInput.pressedButtonIndices.includes(backBoundIdx) ||
        liveGamepadInput.pressedButtonIndices.includes(1))
  );
  const isHoldingBackToExit = isEmulatingMovement && (isGamepadBackPressed || keyboardBackHeld);

  useEffect(() => {
    if (!isHoldingBackToExit) {
      setHoldBProgressPct(0);
      return undefined;
    }

    const startedAt = performance.now();
    const HOLD_DURATION_MS = 1000;
    const intervalId = window.setInterval(() => {
      const elapsed = performance.now() - startedAt;
      const pct = Math.min(100, Math.round((elapsed / HOLD_DURATION_MS) * 100));
      setHoldBProgressPct(pct);
      if (elapsed >= HOLD_DURATION_MS) {
        window.clearInterval(intervalId);
        setHoldBProgressPct(0);
        setKeyboardBackHeld(false);
        setIsEmulatingMovement(false);
      }
    }, 30);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [isHoldingBackToExit]);

  useEffect(() => {
    onControllerMappingWizardChange?.(isWizardOpen);
    return () => {
      onControllerMappingWizardChange?.(false);
    };
  }, [isWizardOpen, onControllerMappingWizardChange]);

  useEffect(() => {
    return () => {
      onSetCapturingAction(null);
    };
  }, [onSetCapturingAction]);

  // Preserve button focus in App Updates if updateStatus swaps conditional UI branches after Check/Install
  useEffect(() => {
    const wantedTestId = preserveUpdatesFocusTestIdRef.current;
    if (!wantedTestId || activeCategory !== 'system') return;
    const activeEl = document.activeElement as HTMLElement | null;
    const container = updatesSectionRef.current;
    if (!container) return;
    if (activeEl && container.contains(activeEl) && activeEl.getAttribute('data-testid') === wantedTestId) {
      return;
    }
    if (!activeEl || activeEl === document.body) {
      const target =
        container.querySelector<HTMLElement>(`[data-testid="${wantedTestId}"]`) ??
        container.querySelector<HTMLElement>('[data-testid="settings-check-updates-btn"]') ??
        container.querySelector<HTMLElement>('[data-testid="settings-install-update-btn"]') ??
        container.querySelector<HTMLElement>('[data-testid="settings-restart-update-btn"]');
      if (target) {
        target.focus({ preventScroll: true });
      }
    }
  }, [activeCategory, updateStatus, isCheckingUpdates, isInstallingUpdate, isRestartingForUpdate]);

  const handleDeleteAllSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDeleting) return;
    if (deleteConfirmInput.trim().toLowerCase() !== 'delete all') {
      setDeleteSuccess(null);
      setDeleteError('Type "delete all" in the field before deleting saved info.');
      return;
    }

    setDeleteError(null);
    setIsDeleting(true);
    try {
      await onDeleteAllSavedInfo();
      setDeleteConfirmInput('');
      setDeleteSuccess('All saved local account data, pins, follows, and settings have been deleted.');
    } finally {
      setIsDeleting(false);
    }
  };

  const streamOffsetPct = clampStreamOffsetPercent(chatSettings.streamOffsetPercent);
  const chatDelaySec = clampChatDelaySeconds(chatSettings.chatDelaySeconds);
  const showKeyPrompts = gamepadBindings.showKeyPrompts !== false;
  const activeKeyPromptStyle: KeyPromptStyle = gamepadBindings.keyPromptStyle ?? 'xbox';
  const keyPromptColored = gamepadBindings.keyPromptColored !== false;

  return (
    <div className="w-full max-w-[1440px] mx-auto px-6 lg:px-10 py-6 lg:py-8 space-y-6">
      {/* Header + Top Sub-Menu Bar right underneath Settings */}
      <div className="space-y-4 border-b border-white/8 pb-4">
        <div className="space-y-1">
          <h1 className="text-2xl lg:text-3xl font-semibold text-white tracking-tight">Settings</h1>
          <p className="text-sm text-slate-400">
            Chat and video, display and layout, controller and keymapping, notifications, and system.
          </p>
        </div>

        <nav
          aria-label="Settings categories"
          data-testid="settings-category-nav"
          className="-mx-2.5 px-2.5 py-2 flex items-center gap-2 overflow-x-auto tv-no-scrollbar"
        >
          {SETTINGS_NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const isActive = activeCategory === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`settings-nav-${item.id}`}
                data-tv-autofocus={idx === 0 ? 'true' : undefined}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => selectCategory(item.id)}
                className={`tv-focusable inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-all ${
                  isActive
                    ? 'bg-[#7C5CFF]/20 text-white border border-[#7C5CFF]/50 shadow-[0_0_14px_rgba(124,92,255,0.22)]'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#A78BFA]' : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="settings-reset-defaults-btn"
            onClick={onResetDefaults}
            className="tv-focusable ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset Defaults
          </button>
        </nav>
      </div>

      {/* Full-Width Active Single Submenu Sheet */}
      <main className="w-full min-w-0 space-y-8">
          {/* 1. Chat and video */}
          {activeCategory === 'chat-video' && (
            <div
              id="settings-cat-chat-video"
              data-testid="settings-chat-video-section"
              className="space-y-6"
            >
              {/* Video Playback Section */}
              <section aria-label="Video playback defaults" className="space-y-3">
                <div>
                  <h2 className="text-base font-semibold text-white">Video Playback</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Default watch resolution and volume shortcut step size.
                  </p>
                </div>

                <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                  {/* Default Watch Resolution */}
                  <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Default Watch Resolution
                      </span>
                      <p className="text-xs text-slate-400">
                        Auto adjusts with your connection; selecting a resolution locks it.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0">
                      {QUALITY_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          data-testid={`watch-resolution-${opt.value}`}
                          onClick={() => onChangeQuality(opt.value)}
                          className={`tv-focusable px-2.5 py-1.5 rounded-md font-mono text-xs font-medium whitespace-nowrap ${
                            quality === opt.value
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Volume Shortcut Step (1%, 5%, 10%, 20%) */}
                  <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Volume Shortcut Step
                      </span>
                      <p className="text-xs text-slate-400">
                        Amount to raise or lower stream audio when pressing Volume Up / Volume Down shortcuts.
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Volume shortcut step percentage"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                    >
                      {VOLUME_STEP_OPTIONS.map((step) => {
                        const activeStep = (gamepadBindings.volumeStepPercent ?? 5) === step;
                        return (
                          <button
                            key={step}
                            type="button"
                            data-testid={`playback-volume-step-${step}`}
                            aria-pressed={activeStep}
                            onClick={() =>
                              onUpdateGamepadBindings({
                                ...gamepadBindings,
                                volumeStepPercent: step,
                              })
                            }
                            className={`tv-focusable px-3 py-1 text-xs font-mono font-semibold rounded-md transition-colors ${
                              activeStep
                                ? 'bg-[#7C5CFF] text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {step}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>

              {/* Chat & Emotes Section */}
              <section
                id="settings-cat-chat"
                aria-label="Chat overlay and emote defaults"
                className="space-y-3"
              >
                <div>
                  <h2 className="text-base font-semibold text-white">Chat &amp; Emotes</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Overlay placement, 10-foot readability, stream offset, and Twitch / BTTV / 7TV / FFZ emotes.
                  </p>
                </div>

                <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                  {/* Layout Mode */}
                  <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Overlay Layout Mode
                      </span>
                      <p className="text-xs text-slate-400">
                        How chat sits alongside the fullscreen stream.
                      </p>
                    </div>
                    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0">
                      {CHAT_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          data-testid={`settings-chat-mode-${opt.value}`}
                          onClick={() => onUpdateChatSettings({ mode: opt.value })}
                          className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                            chatSettings.mode === opt.value
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Text Scale */}
                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        10-Foot Text Scale
                      </span>
                      <p className="text-xs text-slate-400">
                        Adjust message size for couch viewing distance.
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0">
                      {(['large', 'standard', 'compact'] as ChatFontSize[]).map((size) => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => onUpdateChatSettings({ fontSize: size })}
                          className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md capitalize ${
                            chatSettings.fontSize === size
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Backdrop Opacity */}
                  <div className="px-5 py-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <label
                        htmlFor="settings-opacity-slider"
                        className="text-sm font-medium text-slate-100"
                      >
                        Backdrop Opacity
                      </label>
                      <span className="font-mono tabular-nums text-xs text-slate-300">
                        {chatSettings.opacity}%
                      </span>
                    </div>
                    <MenuRangeSlider
                      id="settings-opacity-slider"
                      min={20}
                      max={95}
                      step={5}
                      value={chatSettings.opacity}
                      onChange={(val) => onUpdateChatSettings({ opacity: val })}
                    />
                  </div>

                  {/* Overlay Width */}
                  <div className="px-5 py-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <label
                        htmlFor="settings-width-slider"
                        className="text-sm font-medium text-slate-100"
                      >
                        Overlay Width
                      </label>
                      <span className="font-mono tabular-nums text-xs text-slate-300">
                        {Math.round(chatSettings.widthPercent)}%
                      </span>
                    </div>
                    <MenuRangeSlider
                      id="settings-width-slider"
                      min={MIN_OVERLAY_WIDTH_PCT}
                      max={MAX_OVERLAY_WIDTH_PCT}
                      step={1}
                      value={chatSettings.widthPercent}
                      onChange={(val) => onUpdateChatSettings({ widthPercent: val })}
                    />
                  </div>

                  {/* Stream Position (Fullscreen Docked only) */}
                  {chatSettings.mode === 'fullscreen-docked' && (
                    <div className="px-5 py-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-4">
                        <label
                          htmlFor="settings-stream-offset-slider"
                          className="text-sm font-medium text-slate-100"
                        >
                          Stream Position (Left / Right)
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums text-xs text-slate-300">
                            {streamOffsetPct === 0
                              ? 'Centered'
                              : streamOffsetPct < 0
                                ? `${Math.abs(streamOffsetPct)}% Left`
                                : `${streamOffsetPct}% Right`}
                          </span>
                          {streamOffsetPct !== 0 && (
                            <button
                              type="button"
                              onClick={() => onUpdateChatSettings({ streamOffsetPercent: 0 })}
                              className="tv-focusable px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] font-medium text-slate-200"
                            >
                              Center
                            </button>
                          )}
                        </div>
                      </div>
                      <MenuRangeSlider
                        id="settings-stream-offset-slider"
                        testId="settings-stream-offset-slider"
                        min={MIN_STREAM_OFFSET_PCT}
                        max={MAX_STREAM_OFFSET_PCT}
                        step={1}
                        value={streamOffsetPct}
                        onChange={(val) =>
                          onUpdateChatSettings({
                            streamOffsetPercent: clampStreamOffsetPercent(val),
                          })
                        }
                      />
                    </div>
                  )}

                  {/* Chat Sync Delay */}
                  <div className="px-5 py-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <label
                        htmlFor="settings-chat-delay-slider"
                        className="text-sm font-medium text-slate-100"
                      >
                        Chat Sync Delay
                      </label>
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-xs text-slate-300">
                          {formatChatDelayLabel(chatDelaySec)}
                        </span>
                        {chatDelaySec > 0 && (
                          <button
                            type="button"
                            onClick={() => onUpdateChatSettings({ chatDelaySeconds: 0 })}
                            className="tv-focusable px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] font-medium text-slate-200"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                    <MenuRangeSlider
                      id="settings-chat-delay-slider"
                      testId="settings-chat-delay-slider"
                      min={MIN_CHAT_DELAY_SEC}
                      max={MAX_CHAT_DELAY_SEC}
                      step={CHAT_DELAY_STEP_SEC}
                      value={chatDelaySec}
                      onChange={(val) =>
                        onUpdateChatSettings({
                          chatDelaySeconds: clampChatDelaySeconds(val),
                        })
                      }
                    />
                  </div>

                  {/* Emote & Timestamp Checkboxes */}
                  <label className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-white/[0.02]">
                    <div>
                      <span className="block text-sm font-medium text-slate-100">
                        Global Emotes (BTTV · 7TV · FFZ)
                      </span>
                      <span className="block text-xs text-slate-400">
                        Render site-wide third-party emotes in chat.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={chatSettings.enableBttvGlobal}
                      onChange={(e) =>
                        onUpdateChatSettings({ enableBttvGlobal: e.target.checked })
                      }
                      className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded shrink-0"
                    />
                  </label>

                  <label className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-white/[0.02]">
                    <div>
                      <span className="block text-sm font-medium text-slate-100">
                        Channel Emotes (BTTV · 7TV · FFZ)
                      </span>
                      <span className="block text-xs text-slate-400">
                        Load custom emotes specific to the active streamer.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={chatSettings.enableBttvChannel}
                      onChange={(e) =>
                        onUpdateChatSettings({ enableBttvChannel: e.target.checked })
                      }
                      className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded shrink-0"
                    />
                  </label>

                  {onForceReloadEmotes && (
                    <div className="px-5 py-3.5 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <span className="block text-sm font-medium text-slate-100">
                            Reload BTTV · 7TV · FFZ Emotes
                          </span>
                          <span className="block text-xs text-slate-400">
                            Clear cached emote sets and re-download global &amp; channel emotes if they are not showing up.
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid="settings-force-reload-emotes-btn"
                          disabled={isReloadingEmotes}
                          onClick={() => void onForceReloadEmotes()}
                          className="tv-focusable inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-[#7C5CFF] border border-white/12 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${isReloadingEmotes ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          {isReloadingEmotes ? 'Reloading Emotes...' : 'Force Reload Emotes'}
                        </button>
                      </div>

                      {emoteReloadStatus && (
                        <p
                          role="status"
                          data-testid="settings-reload-emotes-status"
                          className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                            emoteReloadStatus.ok
                              ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                              : 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                          }`}
                        >
                          {emoteReloadStatus.message}
                        </p>
                      )}
                    </div>
                  )}

                  <label className="px-5 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-white/[0.02]">
                    <div>
                      <span className="block text-sm font-medium text-slate-100">
                        Show Timestamps in Chat
                      </span>
                      <span className="block text-xs text-slate-400">
                        Prefix incoming chat messages with local clock time.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={chatSettings.showTimestamps}
                      onChange={(e) =>
                        onUpdateChatSettings({ showTimestamps: e.target.checked })
                      }
                      className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded shrink-0"
                    />
                  </label>
                </div>
              </section>
            </div>
          )}

          {/* 2. Display and layout */}
          {activeCategory === 'display-layout' && (
            <div
              id="settings-cat-display-layout"
              data-testid="settings-display-layout-section"
              className="space-y-6"
            >
              {/* Card Live Previews */}
              <section aria-label="Live video previews on cards" className="space-y-3">
                <div>
                  <h2 className="text-base font-semibold text-white">Card Previews</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Configure live video previews when highlighting channels in Browse and Followed.
                  </p>
                </div>

                <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                  {/* Live Video Preview Toggle */}
                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Live Video Previews on Cards
                      </span>
                      <p className="text-xs text-slate-400">
                        Play a muted live preview when focusing a card in Browse or Followed.
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Enable video previews"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="preview-toggle-on"
                        onClick={() => onUpdateVideoPreview({ enabled: true })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          videoPreview.enabled
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        On
                      </button>
                      <button
                        type="button"
                        data-testid="preview-toggle-off"
                        onClick={() => onUpdateVideoPreview({ enabled: false })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          !videoPreview.enabled
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Off
                      </button>
                    </div>
                  </div>

                  {/* Preview Quality */}
                  <div
                    className={`px-5 py-4 flex items-center justify-between gap-4 transition-opacity ${
                      videoPreview.enabled ? 'opacity-100' : 'opacity-50'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Preview Stream Quality
                      </span>
                      <p className="text-xs text-slate-400">
                        Lower quality starts faster across many cards.
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Video preview quality"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                    >
                      {PREVIEW_QUALITY_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          data-testid={`preview-quality-${opt.value}`}
                          disabled={!videoPreview.enabled}
                          onClick={() => onUpdateVideoPreview({ quality: opt.value })}
                          className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1.5 whitespace-nowrap ${
                            videoPreview.quality === opt.value
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          } disabled:cursor-not-allowed`}
                        >
                          <span className="font-mono font-semibold">{opt.label}</span>
                          <span
                            className={`text-[11px] ${
                              videoPreview.quality === opt.value ? 'text-white/80' : 'text-slate-400'
                            }`}
                          >
                            {opt.hint}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              {/* Channel Sidebar Section */}
              <section
                id="settings-cat-sidebar"
                aria-label="Left sidebar settings"
                data-testid="settings-sidebar-section"
                className="space-y-3"
              >
                <div>
                  <h2 className="text-base font-semibold text-white">Channel Sidebar</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Control sidebar visibility, pinned favorites, suggested live channels, and panel width.
                  </p>
                </div>

                <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Show Left Sidebar
                      </span>
                      <p className="text-xs text-slate-400">
                        Display the left channel navigation panel across Browse, Followed, and Search.
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Toggle left sidebar"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="sidebar-whole-on"
                        onClick={() => onUpdateSidebarSettings({ showSidebar: true })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          sidebarSettings.showSidebar
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        On
                      </button>
                      <button
                        type="button"
                        data-testid="sidebar-whole-off"
                        onClick={() => onUpdateSidebarSettings({ showSidebar: false })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          !sidebarSettings.showSidebar
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Off
                      </button>
                    </div>
                  </div>

                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Minimize Sidebar to Avatars
                      </span>
                      <p className="text-xs text-slate-400">
                        Collapse the sidebar to channel icons and reveal stream details on hover or focus.
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Toggle minimized avatar-only sidebar"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="sidebar-minimized-on"
                        onClick={() => onUpdateSidebarSettings({ minimized: true })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          sidebarSettings.minimized
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        On
                      </button>
                      <button
                        type="button"
                        data-testid="sidebar-minimized-off"
                        onClick={() => onUpdateSidebarSettings({ minimized: false })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          !sidebarSettings.minimized
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Off
                      </button>
                    </div>
                  </div>

                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Show Pinned Channels
                      </span>
                      <p className="text-xs text-slate-400">
                        Pin favorite channels at the top of the sidebar.
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Toggle pinned channels in sidebar"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="sidebar-pinned-on"
                        onClick={() => onUpdateSidebarSettings({ showPinned: true })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          sidebarSettings.showPinned
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        On
                      </button>
                      <button
                        type="button"
                        data-testid="sidebar-pinned-off"
                        onClick={() => onUpdateSidebarSettings({ showPinned: false })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          !sidebarSettings.showPinned
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Off
                      </button>
                    </div>
                  </div>

                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-100">
                        Show Suggested Channels
                      </span>
                      <p className="text-xs text-slate-400">
                        List live suggested streams at the bottom of the sidebar.
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Toggle suggested channels in sidebar"
                      className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="sidebar-suggestions-on"
                        onClick={() => onUpdateSidebarSettings({ showSuggestions: true })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          sidebarSettings.showSuggestions
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        On
                      </button>
                      <button
                        type="button"
                        data-testid="sidebar-suggestions-off"
                        onClick={() => onUpdateSidebarSettings({ showSuggestions: false })}
                        className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                          !sidebarSettings.showSuggestions
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Off
                      </button>
                    </div>
                  </div>

                  <div className="px-5 py-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <label
                        htmlFor="settings-sidebar-width-slider"
                        className="text-sm font-medium text-slate-100"
                      >
                        Sidebar Width
                      </label>
                      <span className="font-mono tabular-nums text-xs text-slate-300">
                        {sidebarSettings.widthPx}px
                      </span>
                    </div>
                    <MenuRangeSlider
                      id="settings-sidebar-width-slider"
                      testId="settings-sidebar-width-slider"
                      min={MIN_SIDEBAR_WIDTH}
                      max={MAX_SIDEBAR_WIDTH}
                      step={10}
                      value={sidebarSettings.widthPx}
                      onChange={(val) =>
                        onUpdateSidebarSettings({
                          widthPx: clampSidebarWidth(val),
                        })
                      }
                    />
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* 3. Controller and keymapping */}
          {activeCategory === 'controller' && (
            <section
              id="settings-cat-controller"
              aria-label="Controller keybinds and shortcuts"
              data-testid="settings-controller-section"
              className="space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">Controller and Keymapping</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Customize gamepad button shortcuts, on-screen key prompt icons, and live controller testing.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="controller-map-wizard-btn"
                    onClick={() => {
                      onSetCapturingAction(null);
                      setIsWizardOpen(true);
                    }}
                    className="tv-focusable inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white whitespace-nowrap shrink-0"
                  >
                    <Gamepad2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Map Controller
                  </button>
                  <button
                    type="button"
                    data-testid="controller-bindings-reset-btn"
                    onClick={() => {
                      onSetCapturingAction(null);
                      onUpdateGamepadBindings(getDefaultGamepadBindings());
                    }}
                    className="tv-focusable inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Reset Controller Defaults
                  </button>
                </div>
              </div>

              <div
                data-tv-columns="true"
                className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
              >
                {/* Left Column: Compact Selectable Controller Map Box + Movement Emulation Toggle */}
                <div
                  data-testid="controller-diagram-left-panel"
                  data-tv-column="controller-diagram"
                  className="xl:col-span-6 xl:sticky xl:top-24 space-y-3.5"
                >
                  <button
                    type="button"
                    data-testid="controller-map-expand-box"
                    onClick={() => setIsControllerMapExpanded(true)}
                    aria-label="Open full-size interactive controller map"
                    className="tv-focusable group block w-full text-left rounded-xl bg-[#0D121B] border border-white/12 hover:border-[#7C5CFF]/60 overflow-hidden shadow-lg transition-colors"
                  >
                    <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-2 bg-[#111620]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                            connectedGamepad ? 'bg-emerald-400' : 'bg-slate-600'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="text-sm font-semibold text-white truncate">
                          Interactive Controller Map
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#7C5CFF]/20 border border-[#7C5CFF]/45 text-xs font-semibold text-[#DDD6FE] group-hover:bg-[#7C5CFF]/35 shrink-0">
                        <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Expand &amp; Focus
                      </span>
                    </div>

                    <ControllerLayoutDiagram
                      compactPreview
                      hideHeader
                      bindings={gamepadBindings}
                      profile={
                        gamepadBindings.mappingProfile && gamepadBindings.mappingProfile !== 'auto'
                          ? gamepadBindings.mappingProfile
                          : detectedGamepadProfile
                      }
                      connectedGamepad={connectedGamepad}
                      liveInput={isEmulatingMovement ? liveGamepadInput : null}
                      capturingAction={capturingAction}
                      hoveredAction={hoveredGamepadAction}
                    />

                    <div className="px-4 py-2.5 border-t border-white/8 bg-[#111620]/80 flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span>Select to open full-size interactive map on top of Settings</span>
                      <span className="font-mono text-[11px] text-slate-300 shrink-0">
                        {connectedGamepad ? 'Connected' : 'Ready'}
                      </span>
                    </div>
                  </button>

                  <div
                    data-testid="controller-emulation-card"
                    className={`rounded-xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      isEmulatingMovement
                        ? 'bg-emerald-500/12 border-emerald-400/50'
                        : 'bg-[#111620] border-white/8'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isEmulatingMovement ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="text-xs font-semibold text-white">
                          {isEmulatingMovement
                            ? 'Controller Movement Emulation Active'
                            : 'Controller Movement Emulation'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300">
                        {isEmulatingMovement
                          ? 'Sticks, D-Pad, and buttons now animate on the diagram only. Hold B for 1 second to toggle off.'
                          : 'Toggle on to test analog sticks, D-Pad, and buttons live on the controller diagram.'}
                      </p>
                      {isEmulatingMovement && holdBProgressPct > 0 && (
                        <div
                          data-testid="controller-emulation-hold-b-indicator"
                          className="pt-1.5 space-y-1"
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono text-emerald-200">
                            <span>Holding B to exit emulation...</span>
                            <span>{holdBProgressPct}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                            <div
                              className="h-full bg-emerald-400 transition-[width] duration-75"
                              style={{ width: `${holdBProgressPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      data-testid="controller-test-mode-toggle"
                      aria-pressed={isEmulatingMovement}
                      onClick={() => {
                        setHoldBProgressPct(0);
                        setKeyboardBackHeld(false);
                        setIsEmulatingMovement((prev) => !prev);
                      }}
                      className={`tv-focusable px-3.5 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        isEmulatingMovement
                          ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100 hover:bg-emerald-500/35'
                          : 'bg-white/[0.06] hover:bg-white/12 border-white/12 text-slate-100'
                      }`}
                    >
                      {isEmulatingMovement
                        ? 'Emulate Movement: On (Hold B 1s)'
                        : 'Emulate Movement: Off'}
                    </button>
                  </div>
                </div>

                {/* Right Column: Clean, Full-Width Stacked Controller Options, Key Prompts & Bindings */}
                <div
                  data-testid="controller-settings-right-panel"
                  data-tv-column="controller-menu"
                  className="xl:col-span-6 space-y-5"
                >
                  {/* Section A: On-Screen Key Prompts (Toggle, Style: Universal/Xbox/PlayStation/Switch, Colored/Monochrome) */}
                  <div
                    data-testid="controller-key-prompts-card"
                    className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8"
                  >
                    <div className="px-5 py-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold text-white">On-Screen Key Prompts</h3>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Show controller button icons on the PiP player, sidebar, and navigation bar.
                          </p>
                        </div>
                        <div
                          role="group"
                          aria-label="Toggle on-screen key prompts"
                          className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                        >
                          <button
                            type="button"
                            data-testid="controller-key-prompts-on"
                            aria-pressed={showKeyPrompts}
                            onClick={() =>
                              onUpdateGamepadBindings({
                                ...gamepadBindings,
                                showKeyPrompts: true,
                              })
                            }
                            className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                              showKeyPrompts
                                ? 'bg-[#7C5CFF] text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            On
                          </button>
                          <button
                            type="button"
                            data-testid="controller-key-prompts-off"
                            aria-pressed={!showKeyPrompts}
                            onClick={() =>
                              onUpdateGamepadBindings({
                                ...gamepadBindings,
                                showKeyPrompts: false,
                              })
                            }
                            className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                              !showKeyPrompts
                                ? 'bg-[#7C5CFF] text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            Off
                          </button>
                        </div>
                      </div>

                      {/* Live Key Prompt Preview Bar */}
                      <div
                        data-testid="controller-key-prompts-preview"
                        className="rounded-lg bg-[#0B0E14] border border-white/8 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="text-[11px] font-medium text-slate-400">
                          Prompt Preview
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                            <KeyPromptBadge
                              action="confirm"
                              bindings={{ ...gamepadBindings, showKeyPrompts: true }}
                              size="sm"
                            />
                            <span>Select</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                            <KeyPromptBadge
                              action="actionX"
                              bindings={{ ...gamepadBindings, showKeyPrompts: true }}
                              size="sm"
                            />
                            <span>Sidebar</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                            <KeyPromptBadge
                              action="actionY"
                              bindings={{ ...gamepadBindings, showKeyPrompts: true }}
                              size="sm"
                            />
                            <span>PiP</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                            <KeyPromptBadge
                              action="bumperLeft"
                              bindings={{ ...gamepadBindings, showKeyPrompts: true }}
                              size="sm"
                            />
                            <KeyPromptBadge
                              action="bumperRight"
                              bindings={{ ...gamepadBindings, showKeyPrompts: true }}
                              size="sm"
                            />
                            <span>Tabs</span>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Key Prompt Button Mapping Look (Universal, Xbox, PlayStation, Switch) */}
                    <div className="px-5 py-3.5 space-y-2.5">
                      <div>
                        <span className="block text-sm font-medium text-slate-100">
                          Button Prompt Style
                        </span>
                        <p className="text-xs text-slate-400">
                          Choose Universal, Xbox, PlayStation, or Nintendo Switch button labels.
                        </p>
                      </div>
                      <div
                        role="group"
                        aria-label="Button prompt style"
                        className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                      >
                        {KEY_PROMPT_STYLE_OPTIONS.map((opt) => {
                          const isSelected = activeKeyPromptStyle === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              data-testid={`controller-key-prompt-style-${opt.value}`}
                              aria-pressed={isSelected}
                              onClick={() =>
                                onUpdateGamepadBindings({
                                  ...gamepadBindings,
                                  keyPromptStyle: opt.value,
                                })
                              }
                              className={`tv-focusable px-2.5 py-2 rounded-lg border text-xs font-semibold text-center transition-colors ${
                                isSelected
                                  ? 'bg-[#7C5CFF] border-[#7C5CFF] text-white'
                                  : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-300 hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Colored vs Monochrome Prompts */}
                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <div>
                        <span className="block text-sm font-medium text-slate-100">
                          Colored Button Prompts
                        </span>
                        <p className="text-xs text-slate-400">
                          Tint face button icons with controller accent colors or use monochrome badges.
                        </p>
                      </div>
                      <div
                        role="group"
                        aria-label="Toggle colored button prompts"
                        className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                      >
                        <button
                          type="button"
                          data-testid="controller-key-prompts-colored-on"
                          aria-pressed={keyPromptColored}
                          onClick={() =>
                            onUpdateGamepadBindings({
                              ...gamepadBindings,
                              keyPromptColored: true,
                            })
                          }
                          className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                            keyPromptColored
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Colored
                        </button>
                        <button
                          type="button"
                          data-testid="controller-key-prompts-colored-off"
                          aria-pressed={!keyPromptColored}
                          onClick={() =>
                            onUpdateGamepadBindings({
                              ...gamepadBindings,
                              keyPromptColored: false,
                            })
                          }
                          className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                            !keyPromptColored
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Monochrome
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Section B: Hardware Profile, Right Stick Scroll, Volume Step */}
                  <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                    {/* Active Controller + Right Stick Toggle */}
                    <div className="px-5 py-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100 min-w-0">
                          <Gamepad2
                            className={`w-4 h-4 shrink-0 ${
                              connectedGamepad ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {connectedGamepad ? connectedGamepad : 'No controller active yet'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs text-slate-300 whitespace-nowrap">
                            Right Stick Scroll
                          </span>
                          <div
                            role="group"
                            aria-label="Toggle right stick scrolling"
                            className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8"
                          >
                            <button
                              type="button"
                              data-testid="controller-right-stick-on"
                              onClick={() =>
                                onUpdateGamepadBindings({
                                  ...gamepadBindings,
                                  enableRightStickScroll: true,
                                })
                              }
                              className={`tv-focusable px-2.5 py-1 text-xs font-medium rounded-md ${
                                gamepadBindings.enableRightStickScroll
                                  ? 'bg-[#7C5CFF] text-white'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              On
                            </button>
                            <button
                              type="button"
                              data-testid="controller-right-stick-off"
                              onClick={() =>
                                onUpdateGamepadBindings({
                                  ...gamepadBindings,
                                  enableRightStickScroll: false,
                                })
                              }
                              className={`tv-focusable px-2.5 py-1 text-xs font-medium rounded-md ${
                                !gamepadBindings.enableRightStickScroll
                                  ? 'bg-[#7C5CFF] text-white'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              Off
                            </button>
                          </div>
                        </div>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {capturingAction
                          ? 'Listening — press any button on your controller to bind it (or Escape to cancel).'
                          : connectedGamepad && detectedGamepadProfile
                            ? `Active layout: ${formatGamepadMappingProfileLabel(detectedGamepadProfile)}. Select any action below to rebind.`
                            : 'Press any button on your controller to connect, or choose buttons from the list below.'}
                      </p>
                    </div>

                    {/* Controller Hardware Layout Profile */}
                    <div className="px-5 py-3.5 space-y-2">
                      <div>
                        <label
                          htmlFor="controller-mapping-profile-select"
                          className="block text-sm font-medium text-slate-100"
                        >
                          Controller Hardware Layout
                        </label>
                        <p className="text-xs text-slate-400">
                          Auto-detect fixes Linux Bluetooth Xbox &amp; 8BitDo button shifts (X/Y/LB/RB).
                        </p>
                      </div>
                      <select
                        id="controller-mapping-profile-select"
                        data-testid="controller-mapping-profile-select"
                        value={gamepadBindings.mappingProfile ?? 'auto'}
                        onChange={(e) => {
                          onSetCapturingAction(null);
                          onUpdateGamepadBindings({
                            ...gamepadBindings,
                            mappingProfile: e.target.value as GamepadMappingProfile,
                          });
                        }}
                        className="tv-focusable w-full rounded-lg bg-[#0B0E14] border border-white/12 px-3 py-2 text-xs text-slate-200 focus:border-[#7C5CFF]"
                      >
                        {GAMEPAD_MAPPING_PROFILE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Volume Shortcut Step (1%, 5%, 10%, 20%) */}
                    <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                      <div>
                        <span className="block text-sm font-medium text-slate-100">
                          Volume Shortcut Step
                        </span>
                        <p className="text-xs text-slate-400">
                          Step size for Volume Up/Down controller shortcuts and Ctrl+Up / Ctrl+Down.
                        </p>
                      </div>
                      <div
                        role="group"
                        aria-label="Volume shortcut step size"
                        className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                      >
                        {VOLUME_STEP_OPTIONS.map((step) => {
                          const activeStep = (gamepadBindings.volumeStepPercent ?? 5) === step;
                          return (
                            <button
                              key={step}
                              type="button"
                              data-testid={`controller-volume-step-${step}`}
                              aria-pressed={activeStep}
                              onClick={() =>
                                onUpdateGamepadBindings({
                                  ...gamepadBindings,
                                  volumeStepPercent: step,
                                })
                              }
                              className={`tv-focusable px-2.5 py-1 text-xs font-mono font-semibold rounded-md transition-colors ${
                                activeStep
                                  ? 'bg-[#7C5CFF] text-white'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              {step}%
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* LB / RB Switch Live Followed Streams */}
                    <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <div>
                        <span className="block text-sm font-medium text-slate-100">
                          Bumpers Switch Live Followed Streams
                        </span>
                        <p className="text-xs text-slate-400">
                          Allow LB / RB in fullscreen player to cycle between your other live followed channels.
                        </p>
                      </div>
                      <div
                        role="group"
                        aria-label="Toggle bumper switching between live followed streams"
                        className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0"
                      >
                        <button
                          type="button"
                          data-testid="controller-bumper-switch-on"
                          aria-pressed={Boolean(gamepadBindings.bumperSwitchFollowedLive)}
                          onClick={() =>
                            onUpdateGamepadBindings({
                              ...gamepadBindings,
                              bumperSwitchFollowedLive: true,
                            })
                          }
                          className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                            gamepadBindings.bumperSwitchFollowedLive
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          On
                        </button>
                        <button
                          type="button"
                          data-testid="controller-bumper-switch-off"
                          aria-pressed={!gamepadBindings.bumperSwitchFollowedLive}
                          onClick={() =>
                            onUpdateGamepadBindings({
                              ...gamepadBindings,
                              bumperSwitchFollowedLive: false,
                            })
                          }
                          className={`tv-focusable px-3 py-1 text-xs font-medium rounded-md ${
                            !gamepadBindings.bumperSwitchFollowedLive
                              ? 'bg-[#7C5CFF] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Off
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Section C: All Bindable Actions (Full-width clean rows so text never wraps crookedly) */}
                  <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                    <div className="px-5 py-3 bg-white/[0.02]">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Button Keybindings
                      </h3>
                    </div>

                    {GAMEPAD_BINDING_DESCRIPTORS.map((desc) => {
                      const boundIndex = gamepadBindings.buttons[desc.action];
                      const isCapturingThis = capturingAction === desc.action;
                      const isPressedLive =
                        isEmulatingMovement &&
                        boundIndex !== null &&
                        Boolean(liveGamepadInput?.pressedButtonIndices.includes(boundIndex));
                      const selectOptions =
                        boundIndex !== null &&
                        !COMMON_GAMEPAD_BUTTON_OPTIONS.some((opt) => opt.index === boundIndex)
                          ? [
                              ...COMMON_GAMEPAD_BUTTON_OPTIONS,
                              { index: boundIndex, label: formatGamepadButtonLabel(boundIndex) },
                            ]
                          : COMMON_GAMEPAD_BUTTON_OPTIONS;

                      return (
                        <div
                          key={desc.action}
                          data-testid={`controller-binding-row-${desc.action}`}
                          data-pressed={isPressedLive ? 'true' : 'false'}
                          onMouseEnter={() => setHoveredGamepadAction(desc.action)}
                          onMouseLeave={() =>
                            setHoveredGamepadAction((curr) => (curr === desc.action ? null : curr))
                          }
                          onFocus={() => setHoveredGamepadAction(desc.action)}
                          onBlur={() =>
                            setHoveredGamepadAction((curr) => (curr === desc.action ? null : curr))
                          }
                          className={`px-5 py-3.5 space-y-2.5 transition-colors ${
                            isCapturingThis
                              ? 'bg-[#7C5CFF]/15'
                              : isPressedLive
                                ? 'bg-emerald-500/12'
                                : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                              <span>{desc.label}</span>
                              {isPressedLive && (
                                <span className="text-[11px] font-mono font-semibold text-emerald-300">
                                  · Pressed
                                </span>
                              )}
                            </div>
                            <KeyPromptBadge
                              action={desc.action}
                              bindings={{ ...gamepadBindings, showKeyPrompts: true }}
                              size="sm"
                            />
                          </div>

                          <p className="text-xs text-slate-400 leading-relaxed">
                            {desc.description}
                          </p>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                            <button
                              type="button"
                              data-testid={`rebind-btn-${desc.action}`}
                              onClick={() =>
                                onSetCapturingAction(isCapturingThis ? null : desc.action)
                              }
                              className={`tv-focusable px-3 py-2 rounded-lg border text-xs font-semibold text-center whitespace-nowrap transition-colors ${
                                isCapturingThis
                                  ? 'bg-[#7C5CFF] border-[#7C5CFF] text-white animate-pulse'
                                  : isPressedLive
                                    ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                                    : 'bg-white/[0.06] hover:bg-white/12 border-white/12 text-slate-100'
                              }`}
                            >
                              {isCapturingThis
                                ? 'Press Button...'
                                : `Bind: ${formatGamepadButtonLabel(boundIndex)}`}
                            </button>

                            <select
                              aria-label={`Choose button for ${desc.label}`}
                              data-testid={`rebind-select-${desc.action}`}
                              value={boundIndex === null ? '' : String(boundIndex)}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const nextIdx = raw === '' ? null : Number(raw);
                                onSetCapturingAction(null);
                                onUpdateGamepadBindings(
                                  assignGamepadBinding(
                                    gamepadBindings,
                                    desc.action,
                                    Number.isInteger(nextIdx) ? nextIdx : null
                                  )
                                );
                              }}
                              className="tv-focusable rounded-lg bg-[#0B0E14] border border-white/12 px-3 py-2 text-xs text-slate-200 focus:border-[#7C5CFF]"
                            >
                              <option value="">Unassigned</option>
                              {selectOptions.map((opt) => (
                                <option key={opt.index} value={String(opt.index)}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 4. Notifications */}
          {activeCategory === 'notifications' && (
            <section
              id="settings-cat-notifications"
              data-testid="settings-notifications-section"
              aria-label="Live and chat notification settings"
              className="space-y-6"
            >
              {liveAlerts && onUpdateLiveAlerts && (
                <LiveAlertsSettingsSection
                  pinnedLogins={pinnedLogins}
                  liveAlerts={liveAlerts}
                  onUpdateLiveAlerts={onUpdateLiveAlerts}
                  onWatchChannelLogin={onWatchChannelLogin}
                />
              )}

              <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">Chat Notifications</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Choose which events slide in at the top of chat, how long they stay visible, or hide them from chat completely.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="notif-reset-defaults-btn"
                  onClick={() =>
                    onUpdateChatSettings({ notifications: getDefaultChatNotificationSettings() })
                  }
                  className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Reset Notification Defaults
                </button>
              </div>

              {/* Global Top Alert Duration Quick Set */}
              <div className="rounded-xl bg-[#111620] border border-white/8 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="block text-sm font-medium text-slate-100">
                    Set All Top Alert Durations
                  </span>
                  <span className="block text-xs text-slate-400">
                    Quickly apply one timer across all event types, then fine-tune any row below.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {GLOBAL_NOTIF_DURATION_PRESETS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      data-testid={`notif-global-duration-${sec}`}
                      onClick={() =>
                        onUpdateChatSettings({
                          notifications: applyDurationToAllNotificationRules(
                            chatSettings.notifications,
                            sec
                          ),
                        })
                      }
                      className="tv-focusable px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-[#7C5CFF] border border-white/10 text-xs font-mono text-slate-200 hover:text-white transition-colors"
                    >
                      {formatNotificationDurationLabel(sec)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Per-Event Type Notification Rules */}
              <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                {CHAT_NOTIFICATION_DESCRIPTORS.map((desc) => {
                  const rule = getNotificationRule(chatSettings.notifications, desc.type);
                  return (
                    <div
                      key={desc.type}
                      data-testid={`notif-rule-row-${desc.type}`}
                      className="px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <span className="block text-sm font-medium text-slate-100">
                          {desc.label}
                        </span>
                        <p className="text-xs text-slate-400">{desc.description}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          data-testid={`notif-top-toggle-${desc.type}`}
                          aria-pressed={rule.showTopBanner}
                          onClick={() =>
                            onUpdateChatSettings({
                              notifications: updateNotificationRule(
                                chatSettings.notifications,
                                desc.type,
                                { showTopBanner: !rule.showTopBanner }
                              ),
                            })
                          }
                          className={`tv-focusable px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                            rule.showTopBanner
                              ? 'bg-[#7C5CFF]/25 border-[#7C5CFF]/60 text-white'
                              : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Top Alert: {rule.showTopBanner ? 'On' : 'Off'}
                        </button>

                        <div
                          className={`inline-flex items-center rounded-lg border border-white/10 bg-white/[0.04] transition-opacity ${
                            rule.showTopBanner ? 'opacity-100' : 'opacity-50'
                          }`}
                        >
                          <button
                            type="button"
                            data-testid={`notif-dur-dec-${desc.type}`}
                            aria-label={`Decrease top alert duration for ${desc.label}`}
                            onClick={() =>
                              onUpdateChatSettings({
                                notifications: updateNotificationRule(
                                  chatSettings.notifications,
                                  desc.type,
                                  {
                                    durationSeconds: stepNotificationDuration(
                                      rule.durationSeconds,
                                      -1
                                    ),
                                  }
                                ),
                              })
                            }
                            className="tv-focusable px-2 py-1 text-xs font-mono text-slate-300 hover:text-white rounded-l-lg"
                          >
                            -
                          </button>
                          <span
                            data-testid={`notif-dur-val-${desc.type}`}
                            className="px-2 py-1 text-xs font-mono tabular-nums text-slate-100 min-w-[68px] text-center"
                          >
                            {formatNotificationDurationLabel(rule.durationSeconds)}
                          </span>
                          <button
                            type="button"
                            data-testid={`notif-dur-inc-${desc.type}`}
                            aria-label={`Increase top alert duration for ${desc.label}`}
                            onClick={() =>
                              onUpdateChatSettings({
                                notifications: updateNotificationRule(
                                  chatSettings.notifications,
                                  desc.type,
                                  {
                                    durationSeconds: stepNotificationDuration(
                                      rule.durationSeconds,
                                      1
                                    ),
                                  }
                                ),
                              })
                            }
                            className="tv-focusable px-2 py-1 text-xs font-mono text-slate-300 hover:text-white rounded-r-lg"
                          >
                            +
                          </button>
                        </div>

                        <button
                          type="button"
                          data-testid={`notif-inchat-toggle-${desc.type}`}
                          aria-pressed={rule.showInChat}
                          onClick={() =>
                            onUpdateChatSettings({
                              notifications: updateNotificationRule(
                                chatSettings.notifications,
                                desc.type,
                                { showInChat: !rule.showInChat }
                              ),
                            })
                          }
                          className={`tv-focusable px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                            rule.showInChat
                              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100'
                              : 'bg-rose-500/12 border-rose-500/30 text-rose-200 hover:text-white'
                          }`}
                        >
                          In Chat: {rule.showInChat ? 'On' : 'Hidden'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              </div>
            </section>
          )}

          {/* 5. System (App Updates + Hidden Channels + Saved Data) */}
          {activeCategory === 'system' && (
            <div
              id="settings-cat-system"
              data-testid="settings-system-section"
              className="space-y-8"
            >
              {/* App Updates + Embedded Linux & Fedora Flatpak */}
              <section
                ref={updatesSectionRef}
                id="settings-cat-updates"
                aria-label="App updates"
                data-testid="settings-updates-section"
                className="space-y-6"
              >
                {onRequestQuitApp && (
                  <div className="space-y-3" data-testid="settings-quit-app-section">
                    <div>
                      <h2 className="text-base font-semibold text-white">App Power</h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Completely close CouchCast and free memory when you are done watching.
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#111620] border border-white/8 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-slate-300">
                        Stops any active stream and exits CouchCast immediately.
                      </div>
                      <button
                        type="button"
                        data-testid="settings-quit-app-btn"
                        onClick={onRequestQuitApp}
                        className="tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-xs font-semibold text-rose-100 whitespace-nowrap shrink-0"
                      >
                        <Power className="w-3.5 h-3.5" aria-hidden="true" />
                        Quit CouchCast
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-white">App Updates</h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Download and apply new CouchCast updates directly inside the app.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-400 shrink-0">
                      <span data-testid="settings-current-version" className="text-slate-200 font-semibold">
                        v{updateStatus?.currentVersion || '1.0.0'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {updateStatus?.patchSource === 'local-override'
                          ? `Patched (${updateStatus.activeOverrideVersion})`
                          : 'Built-in'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Shell v{updateStatus?.nativeVersion || '1.0.0'}</span>
                      {updateStatus?.lastCheckedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Checked {new Date(updateStatus.lastCheckedAt).toLocaleTimeString()}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                    {(updateActionError || updateStatus?.errorMessage) && (
                      <div className="px-5 py-3.5">
                        <div
                          role="alert"
                          data-testid="updates-error-msg"
                          className="rounded-lg bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs text-rose-200 space-y-1"
                        >
                          <div className="font-semibold text-rose-300">Update Check Notice</div>
                          <p className="leading-relaxed">{updateActionError || updateStatus?.errorMessage}</p>
                        </div>
                      </div>
                    )}

                    {/* Status & Action Row */}
                    {updateStatus?.pendingRestartVersion ? (
                      <div
                        data-testid="updates-staged-box"
                        data-tv-group="updates-actions"
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-emerald-500/[0.06]"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>
                              Update v{updateStatus.pendingRestartVersion} downloaded and verified
                            </span>
                          </div>
                          <p className="text-xs text-slate-300">
                            Apply now to reload CouchCast directly into the updated bundle—no AppImage re-download needed.
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="settings-restart-update-btn"
                          data-tv-focus-key="updates-primary-action"
                          aria-busy={isRestartingForUpdate}
                          onClick={() => {
                            if (isRestartingForUpdate) return;
                            preserveUpdatesFocusTestIdRef.current = 'settings-restart-update-btn';
                            void onRestartToUpdate();
                          }}
                          className={`tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white whitespace-nowrap shrink-0 ${
                            isRestartingForUpdate ? 'opacity-60 cursor-wait' : ''
                          }`}
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${isRestartingForUpdate ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          {isRestartingForUpdate ? 'Applying Update...' : 'Apply Update Now'}
                        </button>
                      </div>
                    ) : updateStatus?.updateAvailable &&
                      updateStatus.latestVersion &&
                      updateStatus.updateSource !== 'repository' ? (
                      <div data-testid="updates-available-box" className="px-5 py-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white font-mono tabular-nums">
                            v{updateStatus.latestVersion} available
                          </span>
                          {updateStatus.bundleSizeBytes !== null && (
                            <span className="text-xs font-mono tabular-nums text-slate-400">
                              {(updateStatus.bundleSizeBytes / (1024 * 1024)).toFixed(2)} MB bundle
                            </span>
                          )}
                        </div>

                        {updateStatus.releaseNotes && (
                          <p className="text-xs text-slate-300 line-clamp-3 whitespace-pre-line">
                            {updateStatus.releaseNotes}
                          </p>
                        )}

                        {updateStatus.requiresNativeUpdate && (
                          <p className="text-xs text-amber-300">
                            This update requires AppImage shell v{updateStatus.minNativeVersion}. Download the latest AppImage below once, then resume automatic patching.
                          </p>
                        )}

                        {!updateStatus.canSelfPatch && !updateStatus.requiresNativeUpdate && (
                          <p data-testid="updates-web-mode-note" className="text-xs text-slate-400">
                            You are viewing the browser preview. In-app patching downloads and applies updates directly inside the installed Linux AppImage or Flatpak.
                          </p>
                        )}

                        <div data-tv-group="updates-actions" className="flex flex-wrap items-center gap-2 pt-1">
                          {!updateStatus.requiresNativeUpdate && updateStatus.canSelfPatch && (
                            <button
                              type="button"
                              data-testid="settings-install-update-btn"
                              data-tv-focus-key="updates-install-action"
                              data-tv-focus-fallback="updates-primary-action"
                              aria-busy={isInstallingUpdate}
                              onClick={() => {
                                if (isInstallingUpdate) return;
                                preserveUpdatesFocusTestIdRef.current = 'settings-install-update-btn';
                                void onInstallUpdate();
                              }}
                              className={`tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white whitespace-nowrap ${
                                isInstallingUpdate ? 'opacity-55 cursor-wait' : ''
                              }`}
                            >
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                              {isInstallingUpdate
                                ? 'Downloading & Verifying...'
                                : `Update Now (v${updateStatus.latestVersion})`}
                            </button>
                          )}

                          <button
                            type="button"
                            data-testid="settings-check-updates-btn"
                            data-tv-focus-key="updates-primary-action"
                            aria-busy={isCheckingUpdates}
                            onClick={() => {
                              if (isCheckingUpdates) return;
                              preserveUpdatesFocusTestIdRef.current = 'settings-check-updates-btn';
                              void onCheckForUpdates();
                            }}
                            className={`tv-focusable inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-semibold text-slate-200 whitespace-nowrap ${
                              isCheckingUpdates ? 'opacity-60 cursor-wait' : ''
                            }`}
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            {isCheckingUpdates ? 'Checking...' : 'Check Again'}
                          </button>
                        </div>
                      </div>
                    ) : updateStatus?.updateSource === 'repository' && updateStatus.latestCommitSha ? (
                      <div data-testid="updates-repo-commit-box" className="px-5 py-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-semibold text-white">
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                            <span>
                              {updateStatus.updateAvailable
                                ? `New build detected (${updateStatus.latestCommitSha.slice(0, 7)})`
                                : `Up to date (${updateStatus.latestCommitSha.slice(0, 7)})`}
                            </span>
                          </div>
                          {updateStatus.latestVersion && (
                            <span className="text-xs font-mono tabular-nums text-slate-400">
                              v{updateStatus.latestVersion}
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-slate-300 leading-relaxed">
                          {updateStatus.remoteWorkflowStatus === 'in_progress' ||
                          updateStatus.remoteWorkflowStatus === 'queued'
                            ? 'A new update bundle is currently packaging. Check again in a moment.'
                            : updateStatus.updateAvailable
                              ? 'A newer build is being prepared for in-app download.'
                              : 'CouchCast is running the latest build.'}
                        </p>

                        <div data-tv-group="updates-actions" className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            data-testid="settings-check-updates-btn"
                            data-tv-focus-key="updates-primary-action"
                            aria-busy={isCheckingUpdates}
                            onClick={() => {
                              if (isCheckingUpdates) return;
                              preserveUpdatesFocusTestIdRef.current = 'settings-check-updates-btn';
                              void onCheckForUpdates();
                            }}
                            className={`tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white whitespace-nowrap ${
                              isCheckingUpdates ? 'opacity-60 cursor-wait' : ''
                            }`}
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            {isCheckingUpdates ? 'Checking...' : 'Check for Updates'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-slate-400">
                          {updateStatus?.lastCheckedAt && !updateActionError ? (
                            <span className="text-emerald-300 font-medium">
                              Up to date (v{updateStatus.currentVersion})
                            </span>
                          ) : !updateStatus?.canSelfPatch ? (
                            <span>
                              Check whether a newer CouchCast release bundle is available
                            </span>
                          ) : (
                            <span>Downloads only lightweight UI &amp; API bundles</span>
                          )}
                        </div>

                        <div data-tv-group="updates-actions" className="flex items-center gap-2 shrink-0">
                          {updateStatus?.patchSource === 'local-override' && (
                            <button
                              type="button"
                              data-testid="settings-restore-builtin-btn"
                              data-tv-focus-fallback="updates-primary-action"
                              onClick={() => void onRestoreBuiltinUpdate()}
                              className="tv-focusable px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-medium text-slate-200 whitespace-nowrap"
                            >
                              Restore Built-in Version
                            </button>
                          )}

                          <button
                            type="button"
                            data-testid="settings-check-updates-btn"
                            data-tv-focus-key="updates-primary-action"
                            aria-busy={isCheckingUpdates}
                            onClick={() => {
                              if (isCheckingUpdates) return;
                              preserveUpdatesFocusTestIdRef.current = 'settings-check-updates-btn';
                              void onCheckForUpdates();
                            }}
                            className={`tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white whitespace-nowrap ${
                              isCheckingUpdates ? 'opacity-60 cursor-wait' : ''
                            }`}
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            {isCheckingUpdates ? 'Checking...' : 'Check for Updates'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <FlatpakView embedded />
              </section>

              {/* Saved Data / Hidden Channels & Delete All */}
              <section
                id="settings-cat-danger"
                aria-label="Saved data and hidden channels"
                data-testid="settings-delete-all-section"
                className="space-y-6"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-white">Hidden Channels</h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Channels hidden from Browse and sidebar suggestions.
                      </p>
                    </div>
                    {hiddenLogins.length > 0 && onUnhideAllChannels && (
                      <button
                        type="button"
                        data-testid="settings-unhide-all-btn"
                        onClick={onUnhideAllChannels}
                        className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-medium text-slate-200 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        Unhide All ({hiddenLogins.length})
                      </button>
                    )}
                  </div>

                  <div className="rounded-xl bg-[#111620] border border-white/8 px-5 py-4">
                    {hiddenLogins.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No channels are hidden. Hold A on any channel card to open its menu and hide it from Browse.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {hiddenLogins.map((login) => (
                          <button
                            key={login}
                            type="button"
                            data-testid={`settings-unhide-${login}`}
                            onClick={() => onUnhideChannel?.(login)}
                            className="tv-focusable inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-mono text-slate-200"
                          >
                            <span>@{login}</span>
                            <Eye className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <h2 className="text-base font-semibold text-rose-300">Saved Data</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Permanently clear your Local Only account, followed channels, pinned favorites, hidden list, and stored preferences.
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#111620] border border-rose-500/25 px-5 py-4">
                    <form onSubmit={handleDeleteAllSubmit} noValidate className="space-y-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="delete-all-confirm-input"
                          className="block text-sm font-medium text-slate-200"
                        >
                          Type <span className="font-mono text-white">delete all</span> to confirm
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2.5">
                          <input
                            id="delete-all-confirm-input"
                            data-testid="delete-all-confirm-input"
                            type="text"
                            value={deleteConfirmInput}
                            onChange={(e) => {
                              setDeleteConfirmInput(e.target.value);
                              if (deleteError) setDeleteError(null);
                              if (deleteSuccess) setDeleteSuccess(null);
                            }}
                            placeholder="delete all"
                            aria-invalid={Boolean(deleteError)}
                            className="tv-focusable flex-1 min-w-0 px-3.5 py-2 rounded-lg bg-[#0B0E14] border border-rose-500/30 text-sm text-white placeholder:text-slate-500 focus:border-rose-400"
                          />
                          <button
                            type="submit"
                            data-testid="delete-all-submit-btn"
                            aria-busy={isDeleting}
                            className={`tv-focusable inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white whitespace-nowrap shrink-0 ${
                              isDeleting ? 'opacity-60 cursor-wait' : ''
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            {isDeleting ? 'Deleting...' : 'Delete All Saved Info'}
                          </button>
                        </div>
                      </div>

                      {deleteError && (
                        <p role="alert" data-testid="delete-all-error" className="text-xs text-rose-300">
                          {deleteError}
                        </p>
                      )}

                      {deleteSuccess && (
                        <p role="status" data-testid="delete-all-success" className="text-xs text-emerald-300">
                          {deleteSuccess}
                        </p>
                      )}
                    </form>
                  </div>
                </div>
              </section>
            </div>
          )}
      </main>

      {/* Expanded Focused Full-Size Controller Map Overlay */}
      {isControllerMapExpanded && activeCategory === 'controller' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded Interactive Controller Map"
          data-testid="controller-map-expanded-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isEmulatingMovement) {
              setIsControllerMapExpanded(false);
            }
          }}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 lg:p-8"
        >
          <div className="w-full max-w-[1320px] max-h-[92vh] overflow-y-auto tv-scroll rounded-2xl bg-[#0D121B] border border-[#7C5CFF]/50 shadow-[0_24px_80px_rgba(0,0,0,0.88)]">
            <div className="px-5 py-4 border-b border-white/10 bg-[#111620] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      isEmulatingMovement
                        ? 'bg-emerald-400 animate-pulse'
                        : connectedGamepad
                          ? 'bg-emerald-400'
                          : 'bg-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <h2 className="text-base sm:text-lg font-semibold text-white">
                    Interactive Controller Map
                  </h2>
                </div>
                <p className="text-xs text-slate-400">
                  {isEmulatingMovement
                    ? 'Live input test active — sticks, D-Pad, and buttons animate on the map. Hold B for 1 second to turn off.'
                    : 'Select any callout to rebind its button, or turn on Emulate Movement to test inputs live.'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="controller-expanded-test-mode-toggle"
                  data-tv-autofocus="true"
                  aria-pressed={isEmulatingMovement}
                  onClick={() => {
                    setHoldBProgressPct(0);
                    setKeyboardBackHeld(false);
                    setIsEmulatingMovement((prev) => !prev);
                  }}
                  className={`tv-focusable px-3.5 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                    isEmulatingMovement
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100 hover:bg-emerald-500/35'
                      : 'bg-white/[0.06] hover:bg-white/12 border-white/12 text-slate-100'
                  }`}
                >
                  {isEmulatingMovement
                    ? 'Emulate Movement: On (Hold B 1s)'
                    : 'Emulate Movement: Off'}
                </button>

                <button
                  type="button"
                  data-testid="controller-map-close-btn"
                  onClick={() => {
                    setHoldBProgressPct(0);
                    setKeyboardBackHeld(false);
                    setIsEmulatingMovement(false);
                    setIsControllerMapExpanded(false);
                  }}
                  aria-label="Close expanded controller map"
                  className="tv-focusable inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.08] hover:bg-white/15 border border-white/12 text-xs font-semibold text-white"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                  Close
                </button>
              </div>
            </div>

            {isEmulatingMovement && holdBProgressPct > 0 && (
              <div
                data-testid="controller-expanded-hold-b-indicator"
                className="px-5 py-2.5 bg-emerald-500/10 border-b border-emerald-400/25 space-y-1"
              >
                <div className="flex items-center justify-between text-xs font-mono text-emerald-200">
                  <span>Holding B to exit emulation...</span>
                  <span>{holdBProgressPct}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-[width] duration-75"
                    style={{ width: `${holdBProgressPct}%` }}
                  />
                </div>
              </div>
            )}

            <ControllerLayoutDiagram
              hideHeader
              bindings={gamepadBindings}
              profile={
                gamepadBindings.mappingProfile && gamepadBindings.mappingProfile !== 'auto'
                  ? gamepadBindings.mappingProfile
                  : detectedGamepadProfile
              }
              connectedGamepad={connectedGamepad}
              liveInput={isEmulatingMovement ? liveGamepadInput : null}
              capturingAction={capturingAction}
              hoveredAction={hoveredGamepadAction}
              onSelectCallout={(callout) => {
                if (callout.boundAction) {
                  onSetCapturingAction(
                    capturingAction === callout.boundAction ? null : callout.boundAction
                  );
                }
              }}
            />
          </div>
        </div>
      )}

      <ControllerMappingWizard
        isOpen={isWizardOpen}
        initialBindings={gamepadBindings}
        profile={
          gamepadBindings.mappingProfile && gamepadBindings.mappingProfile !== 'auto'
            ? gamepadBindings.mappingProfile
            : detectedGamepadProfile
        }
        connectedGamepad={connectedGamepad}
        liveInput={liveGamepadInput}
        lastCapturedEvent={wizardCapturedEvent}
        onApplyBindings={onUpdateGamepadBindings}
        onClose={() => setIsWizardOpen(false)}
      />
    </div>
  );
}
