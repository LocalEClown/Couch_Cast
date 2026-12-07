import { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Download,
  Package,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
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
  updateStatus: AppUpdateStatus | null;
  isCheckingUpdates: boolean;
  isInstallingUpdate: boolean;
  isRestartingForUpdate: boolean;
  updateActionError: string | null;
  onChangeQuality: (quality: VideoQuality) => void;
  onUpdateChatSettings: (patch: Partial<ChatOverlaySettings>) => void;
  onUpdateVideoPreview: (patch: Partial<VideoPreviewSettings>) => void;
  onUpdateSidebarSettings: (patch: Partial<SidebarSettings>) => void;
  onSaveUpdateRepo: (repo: string) => Promise<void>;
  onCheckForUpdates: (repoOverride?: string) => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onRestoreBuiltinUpdate: () => Promise<void>;
  onRestartToUpdate: () => Promise<void>;
  onResetDefaults: () => void;
  onDeleteAllSavedInfo: () => Promise<void> | void;
}

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string }> = [
  { value: '1080p60', label: '1080p60 (Source)' },
  { value: '1080p30', label: '1080p30' },
  { value: '720p60', label: '720p60' },
  { value: '480p', label: '480p' },
  { value: 'auto', label: 'Auto' },
];

const PREVIEW_QUALITY_OPTIONS: Array<{ value: PreviewQuality; label: string; hint: string }> = [
  { value: '360p', label: '360p', hint: 'Fastest start' },
  { value: '480p', label: '480p', hint: 'Sharper preview' },
];

export function SettingsView({
  quality,
  chatSettings,
  videoPreview,
  sidebarSettings,
  updateStatus,
  isCheckingUpdates,
  isInstallingUpdate,
  isRestartingForUpdate,
  updateActionError,
  onChangeQuality,
  onUpdateChatSettings,
  onUpdateVideoPreview,
  onUpdateSidebarSettings,
  onSaveUpdateRepo,
  onCheckForUpdates,
  onInstallUpdate,
  onRestoreBuiltinUpdate,
  onRestartToUpdate,
  onResetDefaults,
  onDeleteAllSavedInfo,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<'playback' | 'flatpak'>('playback');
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

  return (
    <div className="px-6 lg:px-8 py-10 space-y-8">
      {/* Settings Header & Section Tabs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-white/10 pb-6">
        <div className="space-y-1.5">
          <h1 className="text-3xl lg:text-4xl font-semibold text-white tracking-tight">Settings</h1>
          <p className="text-sm text-slate-400">
            Configure 1080p60 playback, live stream card video previews, BTTV / 7TV / FFZ chat defaults, and Fedora Flatpak packaging.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex items-center gap-1.5 p-1 rounded-xl bg-[#141923] border border-white/10 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'playback'}
            data-tv-autofocus="true"
            onClick={() => setActiveTab('playback')}
            className={`tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap ${
              activeTab === 'playback'
                ? 'bg-[#7C5CFF] text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            Playback &amp; Chat
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'flatpak'}
            onClick={() => setActiveTab('flatpak')}
            className={`tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap ${
              activeTab === 'flatpak'
                ? 'bg-[#7C5CFF] text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Package className="w-4 h-4" aria-hidden="true" />
            Fedora Flatpak
          </button>
        </div>
      </div>

      {activeTab === 'playback' ? (
        <main className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Video Playback & Live Card Previews */}
          <section
            aria-label="Video playback defaults"
            className="rounded-2xl bg-[#141923] border border-white/8 p-7 space-y-6"
          >
            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-white">Video Playback &amp; Previews</h2>
              <p className="text-sm text-slate-400">
                Preferences save locally across restarts when using a Local Only account.
              </p>
            </div>

            <div className="space-y-6 text-sm">
              <div className="space-y-2">
                <span className="block text-slate-200 font-medium">Default Watch Resolution</span>
                <div className="flex flex-wrap gap-2">
                  {QUALITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChangeQuality(opt.value)}
                      className={`tv-focusable px-3.5 py-2 rounded-lg font-mono text-xs font-medium whitespace-nowrap ${
                        quality === opt.value
                          ? 'bg-[#7C5CFF] text-white'
                          : 'bg-[#0B0E14] text-slate-300 hover:text-white border border-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Stream Card Live Video Preview Toggle */}
              <div className="space-y-4 pt-4 border-t border-white/8">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <span className="block text-slate-200 font-medium">
                      Live Video Previews on Stream Cards
                    </span>
                    <p className="text-xs text-slate-400">
                      Play a muted live HLS video preview when hovering or focusing a stream card in Browse or Followed.
                    </p>
                  </div>

                  <div
                    role="group"
                    aria-label="Enable video previews"
                    className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10 shrink-0"
                  >
                    <button
                      type="button"
                      data-testid="preview-toggle-on"
                      onClick={() => onUpdateVideoPreview({ enabled: true })}
                      className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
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
                      className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
                        !videoPreview.enabled
                          ? 'bg-[#7C5CFF] text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      Off
                    </button>
                  </div>
                </div>

                {/* 360p vs 480p Preview Resolution */}
                <div className={`space-y-2 transition-opacity ${videoPreview.enabled ? 'opacity-100' : 'opacity-50'}`}>
                  <span className="block text-slate-200 font-medium">Video Preview Resolution</span>
                  <div
                    role="group"
                    aria-label="Video preview quality"
                    className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#0B0E14] border border-white/10"
                  >
                    {PREVIEW_QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={`preview-quality-${opt.value}`}
                        disabled={!videoPreview.enabled}
                        onClick={() => onUpdateVideoPreview({ quality: opt.value })}
                        className={`tv-focusable py-2.5 px-3 text-xs font-medium rounded-lg flex items-center justify-center gap-2 ${
                          videoPreview.quality === opt.value
                            ? 'bg-[#7C5CFF] text-white'
                            : 'text-slate-300 hover:text-white'
                        } disabled:cursor-not-allowed`}
                      >
                        <span className="font-mono font-semibold">{opt.label}</span>
                        <span
                          className={`text-[11px] ${
                            videoPreview.quality === opt.value ? 'text-white/85' : 'text-slate-400'
                          }`}
                        >
                          · {opt.hint}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-white/8 flex items-center justify-between gap-4">
              <span className="text-xs text-slate-400">
                VA-API hardware decode enabled automatically in Flatpak launcher
              </span>
              <button
                type="button"
                onClick={onResetDefaults}
                className="tv-focusable inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/12 border border-white/12 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset Defaults
              </button>
            </div>
          </section>

          {/* Chat Overlay & Emote Packs */}
          <section
            aria-label="Chat overlay and emote defaults"
            className="rounded-2xl bg-[#141923] border border-white/8 p-7 space-y-6"
          >
            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-white">Chat Overlay &amp; Emotes</h2>
              <p className="text-sm text-slate-400">
                Tune 10-foot living-room legibility, translucent backdrop opacity, and Twitch / BTTV / 7TV / FFZ emote packs.
              </p>
            </div>

            <div className="space-y-5 text-sm">
              <div className="space-y-2">
                <span className="block text-slate-200 font-medium">Overlay Layout Mode</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1 rounded-xl bg-[#0B0E14] border border-white/10">
                  {(
                    [
                      { value: 'overlay', label: 'Overlay' },
                      { value: 'docked', label: 'Docked' },
                      { value: 'fullscreen-docked', label: 'Fullscreen Docked' },
                      { value: 'hidden', label: 'Hidden' },
                    ] as Array<{ value: ChatLayoutMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`settings-chat-mode-${opt.value}`}
                      onClick={() => onUpdateChatSettings({ mode: opt.value })}
                      className={`tv-focusable py-2 px-2 text-xs font-medium rounded-lg whitespace-nowrap ${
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

              <div className="space-y-2">
                <span className="block text-slate-200 font-medium">10-Foot Text Scale</span>
                <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-[#0B0E14] border border-white/10">
                  {(['large', 'standard', 'compact'] as ChatFontSize[]).map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => onUpdateChatSettings({ fontSize: size })}
                      className={`tv-focusable py-2 text-xs font-medium rounded-lg capitalize ${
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

              <div>
                <div className="flex items-center justify-between text-slate-200 mb-1.5">
                  <label htmlFor="settings-opacity-slider">Backdrop Opacity</label>
                  <span className="font-mono tabular-nums text-xs text-slate-400">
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

              <div>
                <div className="flex items-center justify-between text-slate-200 mb-1.5">
                  <label htmlFor="settings-width-slider">Overlay Width</label>
                  <span className="font-mono tabular-nums text-xs text-slate-400">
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
                  onChange={(e) => onUpdateChatSettings({ widthPercent: Number(e.target.value) })}
                  className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-slate-200 mb-1.5">
                  <label htmlFor="settings-stream-offset-slider">
                    Stream Position (Left / Right)
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-xs text-slate-400">
                      {clampStreamOffsetPercent(chatSettings.streamOffsetPercent) === 0
                        ? 'Centered'
                        : clampStreamOffsetPercent(chatSettings.streamOffsetPercent) < 0
                          ? `${Math.abs(clampStreamOffsetPercent(chatSettings.streamOffsetPercent))}% Left`
                          : `${clampStreamOffsetPercent(chatSettings.streamOffsetPercent)}% Right`}
                    </span>
                    {clampStreamOffsetPercent(chatSettings.streamOffsetPercent) !== 0 && (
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
                  value={clampStreamOffsetPercent(chatSettings.streamOffsetPercent)}
                  onChange={(e) =>
                    onUpdateChatSettings({
                      streamOffsetPercent: clampStreamOffsetPercent(Number(e.target.value)),
                    })
                  }
                  className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-slate-200 mb-1.5">
                  <label htmlFor="settings-chat-delay-slider">Chat Sync Delay</label>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-xs text-slate-400">
                      {formatChatDelayLabel(clampChatDelaySeconds(chatSettings.chatDelaySeconds))}
                    </span>
                    {clampChatDelaySeconds(chatSettings.chatDelaySeconds) > 0 && (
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
                  value={clampChatDelaySeconds(chatSettings.chatDelaySeconds)}
                  onChange={(e) =>
                    onUpdateChatSettings({
                      chatDelaySeconds: clampChatDelaySeconds(Number(e.target.value)),
                    })
                  }
                  className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
                />
              </div>

              <div className="space-y-3 pt-3 border-t border-white/8">
                <label className="flex items-center justify-between cursor-pointer text-slate-200">
                  <span>Global Emotes (BTTV · 7TV · FFZ)</span>
                  <input
                    type="checkbox"
                    checked={chatSettings.enableBttvGlobal}
                    onChange={(e) =>
                      onUpdateChatSettings({ enableBttvGlobal: e.target.checked })
                    }
                    className="tv-focusable w-5 h-5 accent-[#7C5CFF] rounded"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer text-slate-200">
                  <span>Channel Emotes (BTTV · 7TV · FFZ)</span>
                  <input
                    type="checkbox"
                    checked={chatSettings.enableBttvChannel}
                    onChange={(e) =>
                      onUpdateChatSettings({ enableBttvChannel: e.target.checked })
                    }
                    className="tv-focusable w-5 h-5 accent-[#7C5CFF] rounded"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer text-slate-200">
                  <span>Show Timestamps in Chat</span>
                  <input
                    type="checkbox"
                    checked={chatSettings.showTimestamps}
                    onChange={(e) =>
                      onUpdateChatSettings({ showTimestamps: e.target.checked })
                    }
                    className="tv-focusable w-5 h-5 accent-[#7C5CFF] rounded"
                  />
                </label>
              </div>
            </div>
          </section>

          {/* Left Channel Sidebar Visibility Controls */}
          <section
            aria-label="Left sidebar settings"
            data-testid="settings-sidebar-section"
            className="rounded-2xl bg-[#141923] border border-white/8 p-7 space-y-6"
          >
            <div className="flex items-start gap-3">
              <PanelLeft className="w-5 h-5 text-[#7C5CFF] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-xl font-semibold text-white">Left Channel Sidebar</h2>
                <p className="text-sm text-slate-400">
                  Show or hide the entire sidebar, the top pinned list (up to 3), and bottom live suggestions.
                </p>
              </div>
            </div>

            <div className="space-y-5 text-sm">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <span className="block text-slate-200 font-medium">Show Left Sidebar</span>
                  <p className="text-xs text-slate-400">
                    Toggle the entire Twitch-style left channel bar on or off.
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Toggle left sidebar"
                  className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10 shrink-0"
                >
                  <button
                    type="button"
                    data-testid="sidebar-whole-on"
                    onClick={() => onUpdateSidebarSettings({ showSidebar: true })}
                    className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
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
                    className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
                      !sidebarSettings.showSidebar
                        ? 'bg-[#7C5CFF] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Off
                  </button>
                </div>
              </div>

              <div className="flex items-start justify-between gap-4 pt-4 border-t border-white/8">
                <div className="space-y-0.5">
                  <span className="block text-slate-200 font-medium">
                    Show Pinned Channels (Top, max 3)
                  </span>
                  <p className="text-xs text-slate-400">
                    Display up to 3 pinned favorite channels at the top of the sidebar.
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Toggle pinned channels in sidebar"
                  className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10 shrink-0"
                >
                  <button
                    type="button"
                    data-testid="sidebar-pinned-on"
                    onClick={() => onUpdateSidebarSettings({ showPinned: true })}
                    className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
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
                    className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
                      !sidebarSettings.showPinned
                        ? 'bg-[#7C5CFF] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Off
                  </button>
                </div>
              </div>

              <div className="flex items-start justify-between gap-4 pt-4 border-t border-white/8">
                <div className="space-y-0.5">
                  <span className="block text-slate-200 font-medium">
                    Show Suggested Channels (Bottom)
                  </span>
                  <p className="text-xs text-slate-400">
                    Show live channel suggestions at the bottom of the sidebar.
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Toggle suggested channels in sidebar"
                  className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10 shrink-0"
                >
                  <button
                    type="button"
                    data-testid="sidebar-suggestions-on"
                    onClick={() => onUpdateSidebarSettings({ showSuggestions: true })}
                    className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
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
                    className={`tv-focusable px-3 py-1.5 text-xs font-medium rounded-md ${
                      !sidebarSettings.showSuggestions
                        ? 'bg-[#7C5CFF] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Off
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-white/8">
                <div className="flex items-center justify-between text-slate-200 mb-1.5">
                  <label htmlFor="settings-sidebar-width-slider">Sidebar Width</label>
                  <span className="font-mono tabular-nums text-xs text-slate-400">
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
                    onUpdateSidebarSettings({ widthPx: clampSidebarWidth(Number(e.target.value)) })
                  }
                  className="tv-focusable w-full accent-[#7C5CFF] rounded-md"
                />
              </div>
            </div>
          </section>

          {/* App Updates (Silent GitHub Releases UI & API Bundle Patching) */}
          <section
            aria-label="App updates"
            data-testid="settings-updates-section"
            className="rounded-2xl bg-[#141923] border border-white/8 p-7 space-y-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <ArrowUpCircle className="w-5 h-5 text-[#7C5CFF] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <h2 className="text-xl font-semibold text-white">App Updates</h2>
                  <p className="text-sm text-slate-400">
                    Patch CouchCast UI and API updates silently from GitHub Releases without re-downloading the full AppImage.
                  </p>
                </div>
              </div>
              <span
                data-testid="settings-current-version"
                className="font-mono tabular-nums text-xs font-semibold text-slate-200 px-2.5 py-1 rounded-md bg-[#0B0E14] border border-white/10 shrink-0"
              >
                v{updateStatus?.currentVersion || '1.0.0'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-400">
              <span>
                {updateStatus?.patchSource === 'local-override'
                  ? `Patched bundle (${updateStatus.activeOverrideVersion})`
                  : 'Built-in AppImage'}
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

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onCheckForUpdates(repoInput);
              }}
              noValidate
              className="space-y-2.5"
            >
              <label
                htmlFor="updates-github-repo-input"
                className="block text-sm font-medium text-slate-200"
              >
                GitHub Releases Repository
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="updates-github-repo-input"
                  data-testid="updates-github-repo-input"
                  type="text"
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="LocalEClown/CouchCast"
                  className="tv-focusable flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#0B0E14] border border-white/12 text-sm font-mono text-white placeholder:text-slate-500 focus:border-[#7C5CFF]"
                />
                <button
                  type="button"
                  data-testid="updates-save-repo-btn"
                  onClick={() => void onSaveUpdateRepo(repoInput)}
                  className="tv-focusable px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-semibold text-slate-200 whitespace-nowrap shrink-0"
                >
                  Save Repo
                </button>
              </div>
            </form>

            {updateActionError && (
              <p role="alert" data-testid="updates-error-msg" className="text-xs text-rose-300">
                {updateActionError}
              </p>
            )}

            {updateStatus?.pendingRestartVersion ? (
              <div
                data-testid="updates-staged-box"
                className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 p-4 space-y-3"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Update v{updateStatus.pendingRestartVersion} downloaded and verified
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  Restart CouchCast whenever you are ready to switch to the updated bundle.
                </p>
                <button
                  type="button"
                  data-testid="settings-restart-update-btn"
                  disabled={isRestartingForUpdate}
                  onClick={() => void onRestartToUpdate()}
                  className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6B4AF0] disabled:opacity-60 text-xs font-semibold text-white whitespace-nowrap"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${isRestartingForUpdate ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {isRestartingForUpdate ? 'Restarting...' : 'Restart to Update'}
                </button>
              </div>
            ) : updateStatus?.updateAvailable && updateStatus.latestVersion ? (
              <div
                data-testid="updates-available-box"
                className="rounded-xl bg-[#0B0E14] border border-[#7C5CFF]/40 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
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

                <div className="flex flex-wrap items-center gap-2.5">
                  {!updateStatus.requiresNativeUpdate && (
                    <button
                      type="button"
                      data-testid="settings-install-update-btn"
                      disabled={isInstallingUpdate || !updateStatus.canSelfPatch}
                      onClick={() => void onInstallUpdate()}
                      className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6B4AF0] disabled:opacity-55 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      <Download className="w-4 h-4" aria-hidden="true" />
                      {isInstallingUpdate
                        ? 'Downloading & Verifying...'
                        : `Update Now (v${updateStatus.latestVersion})`}
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="settings-check-updates-btn"
                    disabled={isCheckingUpdates}
                    onClick={() => void onCheckForUpdates(repoInput)}
                    className="tv-focusable inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-semibold text-slate-200 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {isCheckingUpdates ? 'Checking...' : 'Check Again'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/8">
                <div className="text-xs text-slate-400">
                  {updateStatus?.lastCheckedAt && !updateActionError ? (
                    <span className="text-emerald-300 font-medium">
                      Up to date (v{updateStatus.currentVersion})
                    </span>
                  ) : !updateStatus?.canSelfPatch ? (
                    <span>
                      Running in browser server mode · In-app patching activates inside the Linux AppImage
                    </span>
                  ) : (
                    <span>Downloads only lightweight UI &amp; API bundles</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {updateStatus?.patchSource === 'local-override' && (
                    <button
                      type="button"
                      data-testid="settings-restore-builtin-btn"
                      onClick={() => void onRestoreBuiltinUpdate()}
                      className="tv-focusable px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-medium text-slate-200 whitespace-nowrap"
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
          </section>

          {/* Red Danger Zone: Delete All Saved Info */}
          <section
            aria-label="Delete all saved info"
            data-testid="settings-delete-all-section"
            className="rounded-2xl bg-rose-950/20 border border-rose-500/40 p-7 space-y-5 lg:col-span-2"
          >
            <div className="flex items-start gap-3">
              <Trash2 className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-xl font-semibold text-rose-300">Delete All Saved Info</h2>
                <p className="text-sm text-rose-100/80 leading-relaxed">
                  Permanently remove your Local Only account, followed channels, pinned channels, and all saved preferences. All local info is also cleared automatically when resetting or uninstalling the app.
                </p>
              </div>
            </div>

            <form onSubmit={handleDeleteAllSubmit} noValidate className="space-y-4">
              <div className="space-y-2">
                <label
                  htmlFor="delete-all-confirm-input"
                  className="block text-sm font-medium text-rose-200"
                >
                  Type <span className="font-mono text-white">delete all</span> to confirm
                </label>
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
                  className="tv-focusable w-full px-4 py-2.5 rounded-xl bg-[#0B0E14] border border-rose-500/35 text-sm text-white placeholder:text-slate-500 focus:border-rose-400"
                />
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

              <button
                type="submit"
                data-testid="delete-all-submit-btn"
                disabled={isDeleting}
                className="tv-focusable inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-sm font-semibold text-white whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                {isDeleting ? 'Deleting...' : 'Delete All Saved Info'}
              </button>
            </form>
          </section>
        </main>
      ) : (
        <FlatpakView embedded />
      )}
    </div>
  );
}
