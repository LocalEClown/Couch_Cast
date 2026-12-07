import { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Download,
  Eye,
  ExternalLink,
  MessageSquare,
  MonitorPlay,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  AppUpdateStatus,
  ChatFontSize,
  ChatLayoutMode,
  ChatOverlaySettings,
  PreviewQuality,
  SidebarSettings,
  VideoPreviewSettings,
  VideoQuality,
} from '../types/twitch';
import { FlatpakView } from './FlatpakView';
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

interface SettingsViewProps {
  quality: VideoQuality;
  chatSettings: ChatOverlaySettings;
  videoPreview: VideoPreviewSettings;
  sidebarSettings: SidebarSettings;
  hiddenLogins?: string[];
  updateStatus: AppUpdateStatus | null;
  isCheckingUpdates: boolean;
  isInstallingUpdate: boolean;
  isRestartingForUpdate: boolean;
  updateActionError: string | null;
  onChangeQuality: (quality: VideoQuality) => void;
  onUpdateChatSettings: (patch: Partial<ChatOverlaySettings>) => void;
  onUpdateVideoPreview: (patch: Partial<VideoPreviewSettings>) => void;
  onUpdateSidebarSettings: (patch: Partial<SidebarSettings>) => void;
  onUnhideChannel?: (login: string) => void;
  onUnhideAllChannels?: () => void;
  onSaveUpdateRepo: (repo: string) => Promise<void>;
  onCheckForUpdates: (repoOverride?: string) => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onRestoreBuiltinUpdate: () => Promise<void>;
  onRestartToUpdate: () => Promise<void>;
  onResetDefaults: () => void;
  onDeleteAllSavedInfo: () => Promise<void> | void;
}

type SettingsCategoryId = 'playback' | 'chat' | 'sidebar' | 'updates' | 'danger';

const SETTINGS_NAV_ITEMS: Array<{
  id: SettingsCategoryId;
  label: string;
  icon: typeof MonitorPlay;
}> = [
  { id: 'playback', label: 'Playback & Previews', icon: MonitorPlay },
  { id: 'chat', label: 'Chat & Emotes', icon: MessageSquare },
  { id: 'sidebar', label: 'Channel Sidebar', icon: PanelLeft },
  { id: 'updates', label: 'App Updates', icon: ArrowUpCircle },
  { id: 'danger', label: 'Saved Data', icon: Trash2 },
];

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string }> = [
  { value: '1080p60', label: '1080p60' },
  { value: '1080p30', label: '1080p30' },
  { value: '720p60', label: '720p60' },
  { value: '480p', label: '480p' },
  { value: 'auto', label: 'Auto' },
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
  hiddenLogins = [],
  updateStatus,
  isCheckingUpdates,
  isInstallingUpdate,
  isRestartingForUpdate,
  updateActionError,
  onChangeQuality,
  onUpdateChatSettings,
  onUpdateVideoPreview,
  onUpdateSidebarSettings,
  onUnhideChannel,
  onUnhideAllChannels,
  onSaveUpdateRepo,
  onCheckForUpdates,
  onInstallUpdate,
  onRestoreBuiltinUpdate,
  onRestartToUpdate,
  onResetDefaults,
  onDeleteAllSavedInfo,
}: SettingsViewProps) {
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>('playback');
  const [repoInput, setRepoInput] = useState(updateStatus?.githubRepo || '');
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteSuccess, setDeleteSuccess] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (updateStatus?.githubRepo !== undefined) {
      setRepoInput(updateStatus.githubRepo);
    }
  }, [updateStatus?.githubRepo]);

  const selectCategory = (id: SettingsCategoryId) => {
    setActiveCategory(id);
  };

  const handleDeleteAllSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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

  return (
    <div className="max-w-[1160px] mx-auto px-6 lg:px-10 py-8 lg:py-10 space-y-8">
      {/* Header */}
      <div className="border-b border-white/8 pb-6">
        <div className="space-y-1">
          <h1 className="text-2xl lg:text-3xl font-semibold text-white tracking-tight">Settings</h1>
          <p className="text-sm text-slate-400">
            Playback, chat overlay, channel sidebar, updates, and Linux packaging.
          </p>
        </div>
      </div>

      <div className="lg:grid lg:grid-cols-[204px_minmax(0,1fr)] lg:gap-10 items-start space-y-6 lg:space-y-0">
        {/* Desktop Sticky Category Rail */}
        <nav
          aria-label="Settings categories"
          className="hidden lg:flex flex-col gap-1 sticky top-24"
        >
          {SETTINGS_NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const isActive = activeCategory === item.id;
            const isDanger = item.id === 'danger';
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`settings-nav-${item.id}`}
                data-tv-autofocus={idx === 0 ? 'true' : undefined}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => selectCategory(item.id)}
                className={`tv-focusable flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-left transition-colors ${
                  isActive
                    ? isDanger
                      ? 'bg-rose-500/12 text-rose-200'
                      : 'bg-white/8 text-white'
                    : isDanger
                      ? 'text-rose-300/80 hover:text-rose-200 hover:bg-rose-500/8'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isDanger
                      ? 'text-rose-400'
                      : isActive
                        ? 'text-[#A78BFA]'
                        : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Compact Mobile/Tablet Category Strip */}
        <nav
          aria-label="Settings quick jump"
          className="flex lg:hidden items-center gap-2 overflow-x-auto pb-1 border-b border-white/8"
        >
          {SETTINGS_NAV_ITEMS.map((item) => {
            const isActive = activeCategory === item.id;
            return (
              <button
                key={`m-${item.id}`}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => selectCategory(item.id)}
                className={`tv-focusable px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#7C5CFF] text-white'
                    : 'text-slate-300 hover:text-white bg-white/[0.04]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Active Single Submenu Sheet */}
        <main className="min-w-0 max-w-3xl space-y-8">
          {/* 1. Video Playback & Previews */}
          {activeCategory === 'playback' && (
            <section
              id="settings-cat-playback"
              aria-label="Video playback defaults"
              className="space-y-3"
            >
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-white">Playback &amp; Previews</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Default player resolution and live hover video previews.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onResetDefaults}
                  className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Reset Defaults
                </button>
              </div>

              <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                {/* Watch Resolution */}
                <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <span className="block text-sm font-medium text-slate-100">
                      Default Watch Resolution
                    </span>
                    <p className="text-xs text-slate-400">
                      Preferred stream quality when opening a channel.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/8 shrink-0">
                    {QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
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
          )}

          {/* 2. Chat Overlay & Emotes */}
          {activeCategory === 'chat' && (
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
                  <input
                    id="settings-opacity-slider"
                    type="range"
                    min={20}
                    max={95}
                    step={5}
                    value={chatSettings.opacity}
                    onChange={(e) => onUpdateChatSettings({ opacity: Number(e.target.value) })}
                    className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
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
                  <input
                    id="settings-width-slider"
                    type="range"
                    min={MIN_OVERLAY_WIDTH_PCT}
                    max={MAX_OVERLAY_WIDTH_PCT}
                    step={1}
                    value={chatSettings.widthPercent}
                    onChange={(e) =>
                      onUpdateChatSettings({ widthPercent: Number(e.target.value) })
                    }
                    className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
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
                    <input
                      id="settings-stream-offset-slider"
                      data-testid="settings-stream-offset-slider"
                      type="range"
                      min={MIN_STREAM_OFFSET_PCT}
                      max={MAX_STREAM_OFFSET_PCT}
                      step={1}
                      value={streamOffsetPct}
                      onChange={(e) =>
                        onUpdateChatSettings({
                          streamOffsetPercent: clampStreamOffsetPercent(Number(e.target.value)),
                        })
                      }
                      className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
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
                  <input
                    id="settings-chat-delay-slider"
                    data-testid="settings-chat-delay-slider"
                    type="range"
                    min={MIN_CHAT_DELAY_SEC}
                    max={MAX_CHAT_DELAY_SEC}
                    step={CHAT_DELAY_STEP_SEC}
                    value={chatDelaySec}
                    onChange={(e) =>
                      onUpdateChatSettings({
                        chatDelaySeconds: clampChatDelaySeconds(Number(e.target.value)),
                      })
                    }
                    className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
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
          )}

          {/* 3. Left Channel Sidebar */}
          {activeCategory === 'sidebar' && (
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
                      Show Pinned Channels
                    </span>
                    <p className="text-xs text-slate-400">
                      Pin up to 3 favorite channels at the top of the sidebar.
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
                  <input
                    id="settings-sidebar-width-slider"
                    data-testid="settings-sidebar-width-slider"
                    type="range"
                    min={MIN_SIDEBAR_WIDTH}
                    max={MAX_SIDEBAR_WIDTH}
                    step={10}
                    value={sidebarSettings.widthPx}
                    onChange={(e) =>
                      onUpdateSidebarSettings({
                        widthPx: clampSidebarWidth(Number(e.target.value)),
                      })
                    }
                    className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
                  />
                </div>
              </div>
            </section>
          )}

          {/* 4. App Updates + Embedded Linux & Fedora Flatpak */}
          {activeCategory === 'updates' && (
            <section
              id="settings-cat-updates"
              aria-label="App updates"
              data-testid="settings-updates-section"
              className="space-y-6"
            >
              <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">App Updates</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Checks your GitHub repository commits and Releases to keep CouchCast current.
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
                </div>
              </div>

              <div className="rounded-xl bg-[#111620] border border-white/8 divide-y divide-white/8">
                {/* GitHub Repo Row */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void onCheckForUpdates(repoInput);
                  }}
                  noValidate
                  className="px-5 py-4 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label
                      htmlFor="updates-github-repo-input"
                      className="text-sm font-medium text-slate-100"
                    >
                      GitHub Releases Repository
                    </label>
                    {updateStatus?.lastCheckedAt && (
                      <span className="text-[11px] font-mono tabular-nums text-slate-400">
                        Checked {new Date(updateStatus.lastCheckedAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="updates-github-repo-input"
                      data-testid="updates-github-repo-input"
                      type="text"
                      value={repoInput}
                      onChange={(e) => setRepoInput(e.target.value)}
                      placeholder="LocalEClown/Couch_Cast"
                      className="tv-focusable flex-1 min-w-0 px-3.5 py-2 rounded-lg bg-[#0B0E14] border border-white/12 text-sm font-mono text-white placeholder:text-slate-500 focus:border-[#7C5CFF]"
                    />
                    <button
                      type="button"
                      data-testid="updates-save-repo-btn"
                      onClick={() => void onSaveUpdateRepo(repoInput)}
                      className="tv-focusable px-4 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-semibold text-slate-200 whitespace-nowrap shrink-0"
                    >
                      Save Repo
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Checks published GitHub Releases first and automatically tracks the repository&apos;s latest commit on <span className="font-mono text-slate-300">main</span> when no Release exists yet.
                  </p>
                  {(updateActionError || updateStatus?.errorMessage) && (
                    <div
                      role="alert"
                      data-testid="updates-error-msg"
                      className="rounded-lg bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs text-rose-200 space-y-1"
                    >
                      <div className="font-semibold text-rose-300">Update Check Notice</div>
                      <p className="leading-relaxed">{updateActionError || updateStatus?.errorMessage}</p>
                    </div>
                  )}
                </form>

                {/* Status & Action Row */}
                {updateStatus?.pendingRestartVersion ? (
                  <div
                    data-testid="updates-staged-box"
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
                      disabled={isRestartingForUpdate}
                      onClick={() => void onRestartToUpdate()}
                      className="tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] disabled:opacity-60 text-xs font-semibold text-white whitespace-nowrap shrink-0"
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
                        This release requires AppImage shell v{updateStatus.minNativeVersion}. Download the latest AppImage from GitHub Releases once, then resume automatic patching.
                      </p>
                    )}

                    {!updateStatus.canSelfPatch && !updateStatus.requiresNativeUpdate && (
                      <p data-testid="updates-web-mode-note" className="text-xs text-slate-400">
                        You are viewing the browser preview. In-app patching downloads and applies updates directly inside the installed Linux AppImage or Flatpak.
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!updateStatus.requiresNativeUpdate && updateStatus.canSelfPatch && (
                        <button
                          type="button"
                          data-testid="settings-install-update-btn"
                          disabled={isInstallingUpdate}
                          onClick={() => void onInstallUpdate()}
                          className="tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] disabled:opacity-55 text-xs font-semibold text-white whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          {isInstallingUpdate
                            ? 'Downloading & Verifying...'
                            : `Update Now (v${updateStatus.latestVersion})`}
                        </button>
                      )}

                      {!updateStatus.canSelfPatch && updateStatus.releaseUrl && (
                        <a
                          href={updateStatus.releaseUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="tv-focusable inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          View Release v{updateStatus.latestVersion}
                        </a>
                      )}

                      <button
                        type="button"
                        data-testid="settings-check-updates-btn"
                        disabled={isCheckingUpdates}
                        onClick={() => void onCheckForUpdates(repoInput)}
                        className="tv-focusable inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-semibold text-slate-200 whitespace-nowrap"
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
                            ? `Newer commit on main (${updateStatus.latestCommitSha.slice(0, 7)})`
                            : `Repository synced (${updateStatus.latestCommitSha.slice(0, 7)})`}
                        </span>
                      </div>
                      {updateStatus.latestVersion && (
                        <span className="text-xs font-mono tabular-nums text-slate-400">
                          Repo v{updateStatus.latestVersion}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                      {updateStatus.remoteWorkflowStatus === 'in_progress' ||
                      updateStatus.remoteWorkflowStatus === 'queued'
                        ? 'GitHub Actions is currently packaging the release bundle for this commit.'
                        : updateStatus.updateAvailable
                          ? 'A newer commit is live in your GitHub repository. Download the updated source or trigger the bundle release action to auto-patch AppImage.'
                          : 'Your repository commit matches the latest tracked build.'}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        data-testid="settings-check-updates-btn"
                        disabled={isCheckingUpdates}
                        onClick={() => void onCheckForUpdates(repoInput)}
                        className="tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] disabled:opacity-60 text-xs font-semibold text-white whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {isCheckingUpdates ? 'Checking...' : 'Check for Updates'}
                      </button>

                      {updateStatus.latestCommitUrl && (
                        <a
                          href={updateStatus.latestCommitUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="tv-focusable inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-medium text-slate-200 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          View Commit
                        </a>
                      )}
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
                          Checks GitHub Releases and main branch commits for updates
                        </span>
                      ) : (
                        <span>Downloads only lightweight UI &amp; API bundles</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {updateStatus?.patchSource === 'local-override' && (
                        <button
                          type="button"
                          data-testid="settings-restore-builtin-btn"
                          onClick={() => void onRestoreBuiltinUpdate()}
                          className="tv-focusable px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-medium text-slate-200 whitespace-nowrap"
                        >
                          Restore Built-in Version
                        </button>
                      )}

                      <button
                        type="button"
                        data-testid="settings-check-updates-btn"
                        disabled={isCheckingUpdates}
                        onClick={() => void onCheckForUpdates(repoInput)}
                        className="tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] disabled:opacity-60 text-xs font-semibold text-white whitespace-nowrap"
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
          )}

          {/* 5. Saved Data / Hidden Channels & Delete All */}
          {activeCategory === 'danger' && (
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
                      No channels are hidden. Use the Hide icon or hold A on any channel card to hide it from Browse.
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
                          disabled={isDeleting}
                          className="tv-focusable inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-xs font-semibold text-white whitespace-nowrap shrink-0"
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
          )}
        </main>
      </div>
    </div>
  );
}
