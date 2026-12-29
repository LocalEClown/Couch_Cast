import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Heart,
  Lock,
  Maximize2,
  MessageSquare,
  Minus,
  Move,
  PanelLeft,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ChannelVod,
  ChatFontSize,
  ChatLayoutMode,
  ChatOverlaySettings,
  SidebarSettings,
  StreamChannel,
  VideoQuality,
} from '../types/twitch';
import {
  hasCustomOverlayGeometry,
  isTopRightOverlayCollision,
  MAX_OVERLAY_WIDTH_PCT,
  MIN_OVERLAY_WIDTH_PCT,
} from '../utils/chatOverlayGeometry';
import {
  clampPipScale,
  DEFAULT_PIP_POSITION,
  DEFAULT_PIP_SCALE,
  pipPixelsToRatio,
  resolvePipBounds,
  resolvePipSidebarInsetPx,
  stepPipPositionByDirection,
  stepPipScale,
  type PipPosition,
} from '../utils/pipGeometry';
import {
  resolvePlayerNavIntent,
  type PlayerNavSnapshot,
  type SpatialDirection,
} from '../utils/spatialNav';
import {
  CHAT_DELAY_STEP_SEC,
  clampChatDelaySeconds,
  formatChatDelayLabel,
  MAX_CHAT_DELAY_SEC,
  MIN_CHAT_DELAY_SEC,
} from '../utils/chatDelayQueue';
import {
  clampStreamOffsetPercent,
  MAX_STREAM_OFFSET_PCT,
  MIN_STREAM_OFFSET_PCT,
} from '../utils/localAccountStorage';
import type { GamepadBindingsConfig } from '../utils/gamepadBindings';
import { formatViewerCount } from '../utils/bttvParser';
import { resolveStreamUptimeLabel } from '../utils/streamUptime';
import { logOperationError } from '../utils/errorLogger';
import type { OutgoingRaidTarget } from '../utils/twitchRaid';
import { useOutgoingRaidDetector } from '../hooks/useOutgoingRaidDetector';
import { useTwitchChat } from '../hooks/useTwitchChat';
import { ChannelSidebar } from './ChannelSidebar';
import { ChatNotificationMenu, type NotificationMenuTarget } from './ChatNotificationMenu';
import { ChatOverlay, type ChatOverlayControls } from './ChatOverlay';
import { HlsVideoPlayer } from './HlsVideoPlayer';
import { KeyPromptBadge } from './KeyPromptBadge';
import { MenuRangeSlider } from './MenuRangeSlider';

export interface PlayerRemoteControls {
  handleBack: () => void;
  togglePlay: () => void;
  toggleMute: () => void;
  cycleChatMode: () => void;
  toggleOverlaySettings: () => void;
  toggleChatLayoutEdit: () => void;
  toggleQualityMenu: () => void;
  toggleOsd: () => void;
  beforeSpatialMove: (direction: SpatialDirection) => boolean;
  beforeSpatialActivate: () => boolean;
}

interface PlayerViewProps {
  channel: StreamChannel;
  vod?: ChannelVod | null;
  mode?: 'fullscreen' | 'pip';
  hasOpenModal?: boolean;
  isFollowed: boolean;
  signedInUser: string | null;
  oauthSessionToken: string | null;
  canSendIrc: boolean;
  quality: VideoQuality;
  chatSettings: ChatOverlaySettings;
  pinnedChannels: StreamChannel[];
  followedLiveChannels: StreamChannel[];
  suggestedChannels: StreamChannel[];
  pinnedLogins: string[];
  followedLogins: string[];
  sidebarSettings: SidebarSettings;
  gamepadBindings?: GamepadBindingsConfig | null;
  pinLimitNotice: string | null;
  isMuted?: boolean;
  volume?: number;
  volumeShortcutNonce?: number;
  pipPosition?: PipPosition | null;
  onMuteChange?: (muted: boolean) => void;
  onVolumeChange?: (volume: number) => void;
  onChangePipPosition?: (position: PipPosition | null) => void;
  onOpenNotificationSettings?: () => void;
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onTogglePin: (login: string) => void;
  onResizeSidebar: (widthPx: number) => void;
  onUpdateSidebarSettings?: (patch: Partial<SidebarSettings>) => void;
  onBack: () => void;
  onExpandFromPip?: () => void;
  onClosePip?: () => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onRequestUnfollow?: (channel: StreamChannel) => void;
  onChangeQuality: (quality: VideoQuality) => void;
  lowLatencyMode?: boolean;
  showVideoStats?: boolean;
  onChangeLowLatencyMode?: (enabled: boolean) => void;
  onChangeShowVideoStats?: (enabled: boolean) => void;
  onUpdateChatSettings: (patch: Partial<ChatOverlaySettings>) => void;
  isReloadingEmotes?: boolean;
  emoteReloadStatus?: { ok: boolean; message: string } | null;
  onForceReloadEmotes?: () => Promise<void> | void;
  onOutgoingRaid?: (target: OutgoingRaidTarget) => void;
  onRegisterRemoteControls?: (controls: PlayerRemoteControls | null) => void;
}

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string; spec: string }> = [
  { value: 'auto', label: 'Auto', spec: 'Adaptive · adjusts for buffer' },
  { value: '1080p60', label: '1080p60 (Source)', spec: 'Locked · 1920×1080 · 60fps' },
  { value: '1080p30', label: '1080p30', spec: 'Locked · 1920×1080 · 30fps' },
  { value: '720p60', label: '720p60', spec: 'Locked · 1280×720 · 60fps' },
  { value: '480p', label: '480p', spec: 'Locked · 854×480' },
  { value: '360p', label: '360p', spec: 'Locked · 640×360' },
];

const CHAT_MODE_OPTIONS: Array<{ value: ChatLayoutMode; label: string; desc: string }> = [
  { value: 'overlay', label: 'Overlay', desc: 'Translucent chat over video' },
  { value: 'docked', label: 'Docked', desc: 'Side-by-side chat column' },
  {
    value: 'fullscreen-docked',
    label: 'Fullscreen Docked',
    desc: 'Centered fullscreen video behind docked chat',
  },
  { value: 'hidden', label: 'Hidden', desc: 'Full video without chat' },
];

const OSD_AUTO_HIDE_MS = 4000;

function HdBadgeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-5 h-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
      <path d="M7.25 9v6M10.75 9v6M7.25 12h3.5" />
      <path d="M13.75 9h1.6a2.4 2.4 0 0 1 2.4 2.4v1.2a2.4 2.4 0 0 1-2.4 2.4h-1.6V9Z" />
    </svg>
  );
}

export function PlayerView({
  channel,
  vod = null,
  mode = 'fullscreen',
  hasOpenModal = false,
  isFollowed,
  signedInUser,
  oauthSessionToken,
  canSendIrc,
  quality,
  chatSettings,
  pinnedChannels,
  followedLiveChannels,
  suggestedChannels,
  pinnedLogins,
  followedLogins,
  sidebarSettings,
  gamepadBindings = null,
  pinLimitNotice,
  isMuted: controlledMuted,
  volume: controlledVolume,
  volumeShortcutNonce = 0,
  pipPosition = null,
  onMuteChange,
  onVolumeChange,
  onChangePipPosition,
  onOpenNotificationSettings,
  onSelectChannel,
  onInspectChannel,
  onTogglePin,
  onResizeSidebar,
  onUpdateSidebarSettings,
  onBack,
  onExpandFromPip,
  onClosePip,
  onToggleFollow,
  onRequestUnfollow,
  onChangeQuality,
  lowLatencyMode = true,
  showVideoStats = false,
  onChangeLowLatencyMode,
  onChangeShowVideoStats,
  onUpdateChatSettings,
  isReloadingEmotes = false,
  emoteReloadStatus = null,
  onForceReloadEmotes,
  onOutgoingRaid,
  onRegisterRemoteControls,
}: PlayerViewProps) {
  const isPip = mode === 'pip';
  const stageRef = useRef<HTMLDivElement>(null);
  const topOsdRef = useRef<HTMLDivElement>(null);
  const bottomOsdRef = useRef<HTMLDivElement>(null);
  const playBtnRef = useRef<HTMLButtonElement>(null);
  const liveSyncBtnRef = useRef<HTMLButtonElement>(null);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const channelsTabBtnRef = useRef<HTMLButtonElement>(null);
  const followBtnRef = useRef<HTMLButtonElement>(null);
  const avatarBtnRef = useRef<HTMLButtonElement>(null);
  const volumeBtnRef = useRef<HTMLButtonElement>(null);
  const chatModeBtnRef = useRef<HTMLButtonElement>(null);
  const overlayBtnRef = useRef<HTMLButtonElement>(null);
  const qualityBtnRef = useRef<HTMLButtonElement>(null);
  const chatOverlayControlsRef = useRef<ChatOverlayControls | null>(null);
  const lastDrawerRef = useRef<'channelsSidebar' | 'volume' | 'chatMode' | 'overlay' | 'quality' | null>(null);
  const lastBottomBarControlRef = useRef<
    'play' | 'live' | 'volume' | 'chat-mode' | 'overlay' | 'quality'
  >('chat-mode');
  const lastMousePosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const didDragPipRef = useRef(false);
  const pipPositionRef = useRef(pipPosition);
  pipPositionRef.current = pipPosition;
  const onChangePipPositionRef = useRef(onChangePipPosition);
  onChangePipPositionRef.current = onChangePipPosition;

  const [isPlaying, setIsPlaying] = useState(true);
  const [localMuted, setLocalMuted] = useState(false);
  const [localVolume, setLocalVolume] = useState(80);
  const isMuted = controlledMuted ?? localMuted;
  const volume = controlledVolume ?? localVolume;
  const setIsMuted = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === 'function' ? next(isMuted) : next;
      setLocalMuted(resolved);
      onMuteChange?.(resolved);
    },
    [isMuted, onMuteChange]
  );
  const setVolume = useCallback(
    (next: number) => {
      setLocalVolume(next);
      onVolumeChange?.(next);
    },
    [onVolumeChange]
  );
  const [showOsd, setShowOsd] = useState(true);
  const [osdActivityNonce, setOsdActivityNonce] = useState(0);
  const [showVolumeHud, setShowVolumeHud] = useState(false);
  const volumeHudMountRef = useRef(false);

  // All OSD icon popovers & left channels drawer default to closed
  const [showChannelsSidebar, setShowChannelsSidebar] = useState(false);
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);
  const showVolumeSliderRef = useRef(showVolumeSlider);
  showVolumeSliderRef.current = showVolumeSlider;

  useEffect(() => {
    if (!volumeHudMountRef.current) {
      volumeHudMountRef.current = true;
      return undefined;
    }
    if (showVolumeSliderRef.current) {
      setShowVolumeHud(false);
      return undefined;
    }
    setShowVolumeHud(true);
    const timer = window.setTimeout(() => {
      setShowVolumeHud(false);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [volume, isMuted, volumeShortcutNonce]);

  const [showChatModeMenu, setShowChatModeMenu] = useState(false);
  const [showOverlaySettings, setShowOverlaySettings] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [notificationMenuTarget, setNotificationMenuTarget] = useState<NotificationMenuTarget | null>(
    null
  );
  const [isChatLayoutEditing, setIsChatLayoutEditing] = useState(false);
  const [isDraggingPip, setIsDraggingPip] = useState(false);
  const [isPipMoveMode, setIsPipMoveMode] = useState(false);
  const [pipEditSubMode, setPipEditSubMode] = useState<'move' | 'resize'>('move');
  const pipEditSubModeRef = useRef<'move' | 'resize'>('move');
  pipEditSubModeRef.current = pipEditSubMode;
  const [viewportSize, setViewportSize] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [detectedRes, setDetectedRes] = useState<string | null>(null);
  const [liveSyncNonce, setLiveSyncNonce] = useState(0);
  const [isSyncingLive, setIsSyncingLive] = useState(false);
  const [uptimeNowMs, setUptimeNowMs] = useState(() => Date.now());
  const [liveStreamMeta, setLiveStreamMeta] = useState<{
    login: string;
    startedAt?: string;
    avatarUrl?: string;
    uptime?: string;
  } | null>(null);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);

  const normalizedChannelLogin = channel.login.trim().toLowerCase();
  const matchingLiveMeta =
    liveStreamMeta && liveStreamMeta.login === normalizedChannelLogin ? liveStreamMeta : null;
  const effectiveAvatarUrl = channel.avatarUrl || matchingLiveMeta?.avatarUrl;
  const effectiveStartedAt = channel.startedAt || matchingLiveMeta?.startedAt;
  const effectiveUptimeRaw = channel.uptime || matchingLiveMeta?.uptime;

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [effectiveAvatarUrl, normalizedChannelLogin]);

  // Fetch stream start time / avatar when opening a live channel that lacks them
  useEffect(() => {
    if (Boolean(vod?.id) || !normalizedChannelLogin) return undefined;
    if (channel.startedAt && channel.avatarUrl) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/twitch/channels/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ logins: [normalizedChannelLogin] }),
        });
        if (!res.ok || cancelled) return;
        const payload = (await res.json()) as { channels?: StreamChannel[] };
        const hydrated = payload.channels?.find(
          (ch) => ch.login.trim().toLowerCase() === normalizedChannelLogin
        );
        if (!hydrated || cancelled) return;
        setLiveStreamMeta({
          login: normalizedChannelLogin,
          ...(hydrated.startedAt ? { startedAt: hydrated.startedAt } : {}),
          ...(hydrated.avatarUrl ? { avatarUrl: hydrated.avatarUrl } : {}),
          ...(hydrated.uptime ? { uptime: hydrated.uptime } : {}),
        });
      } catch {
        // non-fatal metadata hydration
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [normalizedChannelLogin, vod?.id, channel.startedAt, channel.avatarUrl]);

  // Tick live uptime clock every second while fullscreen OSD is visible
  useEffect(() => {
    if (isPip || Boolean(vod?.id) || !showOsd) return undefined;
    setUptimeNowMs(Date.now());
    const timer = window.setInterval(() => {
      setUptimeNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPip, vod?.id, showOsd, normalizedChannelLogin, effectiveStartedAt]);

  const hasOpenMenu =
    showChannelsSidebar ||
    showVolumeSlider ||
    showChatModeMenu ||
    showOverlaySettings ||
    showQualityMenu ||
    Boolean(notificationMenuTarget);

  const chatDelaySeconds = clampChatDelaySeconds(chatSettings.chatDelaySeconds);

  const {
    messages,
    allEmotes,
    globalBttvEmotes,
    channelBttvEmotes,
    bttvCount,
    badgeLookup,
    ircState,
    ircAuthMode,
    topEvent,
    recentEventsById,
    refreshChannelEvents,
    reloadEmotes,
    emoteReloadNonce,
    dismissTopEvent,
    sendLocalMessage,
  } = useTwitchChat({
    channel,
    enableBttvGlobal: chatSettings.enableBttvGlobal,
    enableBttvChannel: chatSettings.enableBttvChannel,
    chatDelaySeconds,
    notificationSettings: chatSettings.notifications,
    signedInUser,
    oauthSessionToken,
    canSendIrc,
  });

  const [raidNotice, setRaidNotice] = useState<{
    fromName: string;
    toName: string;
    viewerCount: number | null;
  } | null>(null);
  const raidNoticeTimerRef = useRef<number | null>(null);
  const channelDisplayNameRef = useRef(channel.displayName);
  channelDisplayNameRef.current = channel.displayName;
  const onOutgoingRaidRef = useRef(onOutgoingRaid);
  onOutgoingRaidRef.current = onOutgoingRaid;

  useEffect(() => {
    return () => {
      if (raidNoticeTimerRef.current !== null) {
        window.clearTimeout(raidNoticeTimerRef.current);
        raidNoticeTimerRef.current = null;
      }
    };
  }, []);

  const handleOutgoingRaidDetected = useCallback((target: OutgoingRaidTarget) => {
    setRaidNotice({
      fromName: channelDisplayNameRef.current || target.fromLogin,
      toName: target.toDisplayName || target.toLogin,
      viewerCount: target.viewerCount ?? null,
    });
    if (raidNoticeTimerRef.current !== null) {
      window.clearTimeout(raidNoticeTimerRef.current);
    }
    raidNoticeTimerRef.current = window.setTimeout(() => {
      setRaidNotice(null);
      raidNoticeTimerRef.current = null;
    }, 4500);
    onOutgoingRaidRef.current?.(target);
  }, []);

  useOutgoingRaidDetector({
    channelLogin: channel.login,
    isVod: Boolean(vod?.id),
    oauthSessionToken,
    onOutgoingRaid: handleOutgoingRaidDetected,
  });

  const handleSyncToLiveEdge = useCallback(() => {
    setIsPlaying(true);
    setLiveSyncNonce((n) => n + 1);
    setOsdActivityNonce((n) => n + 1);
  }, []);

  const closeAllMenus = useCallback(() => {
    setShowChannelsSidebar(false);
    setShowVolumeSlider(false);
    setShowChatModeMenu(false);
    setShowOverlaySettings(false);
    setShowQualityMenu(false);
    setNotificationMenuTarget(null);
  }, []);

  const getLastBottomBarButton = useCallback((): HTMLButtonElement | null => {
    switch (lastBottomBarControlRef.current) {
      case 'play':
        return playBtnRef.current;
      case 'live':
        return liveSyncBtnRef.current ?? chatModeBtnRef.current ?? playBtnRef.current;
      case 'volume':
        return volumeBtnRef.current ?? chatModeBtnRef.current ?? playBtnRef.current;
      case 'chat-mode':
        return chatModeBtnRef.current ?? playBtnRef.current;
      case 'overlay':
        return overlayBtnRef.current ?? chatModeBtnRef.current ?? playBtnRef.current;
      case 'quality':
        return qualityBtnRef.current ?? chatModeBtnRef.current ?? playBtnRef.current;
      default:
        return chatModeBtnRef.current ?? playBtnRef.current;
    }
  }, []);

  const revealOsd = useCallback(
    (focusTrigger = false) => {
      setShowOsd(true);
      setOsdActivityNonce((n) => n + 1);
      if (focusTrigger) {
        window.setTimeout(() => {
          const targetBtn = getLastBottomBarButton();
          targetBtn?.focus({ preventScroll: true });
        }, 20);
      }
    },
    [getLastBottomBarButton]
  );

  const hideOsd = useCallback(() => {
    closeAllMenus();
    lastDrawerRef.current = null;
    setShowOsd(false);
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      (topOsdRef.current?.contains(active) || bottomOsdRef.current?.contains(active))
    ) {
      active.blur();
    }
  }, [closeAllMenus]);

  useEffect(() => {
    setElapsedSeconds(0);
    setDetectedRes(null);
    closeAllMenus();
    lastBottomBarControlRef.current = 'chat-mode';
    if (!isPip) {
      setShowOsd(true);
      setOsdActivityNonce((n) => n + 1);
      window.setTimeout(() => {
        const defaultBtn = chatModeBtnRef.current ?? playBtnRef.current;
        defaultBtn?.focus({ preventScroll: true });
      }, 25);
    }
  }, [channel.login, vod?.id, isPip, closeAllMenus]);

  useEffect(() => {
    closeAllMenus();
    if (isPip) {
      setShowOsd(false);
    } else {
      setIsPipMoveMode(false);
      lastBottomBarControlRef.current = 'chat-mode';
      setShowOsd(true);
      setOsdActivityNonce((n) => n + 1);
      window.setTimeout(() => {
        const defaultBtn = chatModeBtnRef.current ?? playBtnRef.current;
        defaultBtn?.focus({ preventScroll: true });
      }, 25);
    }
  }, [isPip, closeAllMenus]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Continuous hold-arrow-to-move or hold-arrow-to-resize PiP loop: glides smoothly while arrow/D-Pad button is held and stops immediately on release
  useEffect(() => {
    if (!isPip || !isPipMoveMode) return undefined;

    type ArrowDir = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
    const heldDirs = new Set<ArrowDir>();
    let rafId = 0;
    let lastTime = 0;

    const isArrowDir = (key: string): key is ArrowDir =>
      key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight';

    const applyArrowStep = (
      pos: PipPosition | null | undefined,
      dir: ArrowDir,
      stepAmount: number
    ): PipPosition => {
      if (pipEditSubModeRef.current === 'resize') {
        const delta = dir === 'ArrowRight' || dir === 'ArrowUp' ? stepAmount : -stepAmount;
        return stepPipScale(pos, delta);
      }
      return stepPipPositionByDirection(pos, dir, stepAmount);
    };

    const tick = (now: number) => {
      if (heldDirs.size === 0) {
        rafId = 0;
        lastTime = 0;
        return;
      }
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0.016;
      lastTime = now;
      const stepRatio = Math.max(0.004, 0.44 * dt);

      let nextPos = pipPositionRef.current;
      for (const dir of heldDirs) {
        nextPos = applyArrowStep(nextPos, dir, stepRatio);
      }
      pipPositionRef.current = nextPos;
      onChangePipPositionRef.current?.(nextPos);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoopIfNeeded = () => {
      if (!rafId && heldDirs.size > 0) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const stopLoopIfEmpty = () => {
      if (heldDirs.size === 0 && rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
        lastTime = 0;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      if (isArrowDir(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        if (!heldDirs.has(e.key)) {
          heldDirs.add(e.key);
          const initialPos = applyArrowStep(pipPositionRef.current, e.key, 0.03);
          pipPositionRef.current = initialPos;
          onChangePipPositionRef.current?.(initialPos);
          startLoopIfNeeded();
        }
        return;
      }
      if (e.key === '+' || e.key === '=' || e.key === ']') {
        e.preventDefault();
        e.stopPropagation();
        const nextPos = stepPipScale(pipPositionRef.current, 0.08);
        pipPositionRef.current = nextPos;
        onChangePipPositionRef.current?.(nextPos);
        return;
      }
      if (e.key === '-' || e.key === '_' || e.key === '[') {
        e.preventDefault();
        e.stopPropagation();
        const nextPos = stepPipScale(pipPositionRef.current, -0.08);
        pipPositionRef.current = nextPos;
        onChangePipPositionRef.current?.(nextPos);
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        e.stopPropagation();
        setPipEditSubMode((prev) => (prev === 'move' ? 'resize' : 'move'));
        return;
      }
      if (
        e.key === 'Escape' ||
        e.key === 'Backspace' ||
        e.key === 'Enter' ||
        e.key === ' '
      ) {
        e.preventDefault();
        e.stopPropagation();
        heldDirs.clear();
        stopLoopIfEmpty();
        setIsPipMoveMode(false);
        setPipEditSubMode('move');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isArrowDir(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        heldDirs.delete(e.key);
        stopLoopIfEmpty();
      }
    };

    const onBlur = () => {
      heldDirs.clear();
      stopLoopIfEmpty();
    };

    const onGamepadPipNudge = (e: Event) => {
      const detail = (e as CustomEvent<{ direction?: string }>).detail;
      if (detail?.direction && isArrowDir(detail.direction)) {
        const nextPos = applyArrowStep(pipPositionRef.current, detail.direction, 0.05);
        pipPositionRef.current = nextPos;
        onChangePipPositionRef.current?.(nextPos);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('couchcast:pip-nudge', onGamepadPipNudge);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('couchcast:pip-nudge', onGamepadPipNudge);
    };
  }, [isPip, isPipMoveMode]);

  // Lock page-level overflow while watching fullscreen so scrolling chat or focusing bottom controls can never shift the viewport/overlay
  useEffect(() => {
    if (isPip || typeof document === 'undefined') return undefined;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [isPip]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  // Auto-hide stream name & transport OSD after inactivity unless a menu popover, modal, or layout editor is open
  useEffect(() => {
    if (isPip || hasOpenModal || !showOsd || hasOpenMenu || isChatLayoutEditing) return;
    const timer = window.setTimeout(() => {
      hideOsd();
    }, OSD_AUTO_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [isPip, hasOpenModal, showOsd, hasOpenMenu, isChatLayoutEditing, osdActivityNonce, hideOsd]);

  const cycleChatMode = () => {
    const order: ChatLayoutMode[] = ['overlay', 'docked', 'fullscreen-docked', 'hidden'];
    const idx = order.indexOf(chatSettings.mode);
    const next = order[(idx + 1) % order.length];
    onUpdateChatSettings({ mode: next });
  };

  const streamOffsetPercent = clampStreamOffsetPercent(chatSettings.streamOffsetPercent);
  const fullscreenDockedReserveRight =
    chatSettings.mode === 'fullscreen-docked'
      ? `clamp(172px, ${chatSettings.widthPercent}%, 460px)`
      : null;

  const handleRegisterChatControls = useCallback((controls: ChatOverlayControls | null) => {
    chatOverlayControlsRef.current = controls;
  }, []);

  const currentChatMode: ChatLayoutMode = vod ? 'hidden' : chatSettings.mode;

  const remoteStateRef = useRef({
    showOsd,
    showChannelsSidebar,
    showVolumeSlider,
    showChatModeMenu,
    showOverlaySettings,
    showQualityMenu,
    chatMode: currentChatMode,
    notificationMenuOpen: Boolean(notificationMenuTarget),
    onBack,
    cycleChatMode,
  });
  remoteStateRef.current = {
    showOsd,
    showChannelsSidebar,
    showVolumeSlider,
    showChatModeMenu,
    showOverlaySettings,
    showQualityMenu,
    chatMode: currentChatMode,
    notificationMenuOpen: Boolean(notificationMenuTarget),
    onBack,
    cycleChatMode,
  };

  // Expose remote/controller actions to App.tsx
  useEffect(() => {
    if (!onRegisterRemoteControls) return;
    onRegisterRemoteControls({
      handleBack: () => {
        if (remoteStateRef.current.notificationMenuOpen) {
          setNotificationMenuTarget(null);
          return;
        }
        if (chatOverlayControlsRef.current?.isEmotePickerOpen()) {
          chatOverlayControlsRef.current.closeEmotePicker(true);
          return;
        }
        if (chatOverlayControlsRef.current?.isEditingLayout()) {
          chatOverlayControlsRef.current.exitLayoutEdit(true);
          return;
        }
        const cur = remoteStateRef.current;
        if (cur.showChannelsSidebar) {
          setShowChannelsSidebar(false);
        } else if (cur.showOverlaySettings) {
          setShowOverlaySettings(false);
        } else if (cur.showQualityMenu) {
          setShowQualityMenu(false);
        } else if (cur.showChatModeMenu) {
          setShowChatModeMenu(false);
        } else if (cur.showVolumeSlider) {
          setShowVolumeSlider(false);
          setShowVolumeHud(false);
        } else if (cur.showOsd) {
          hideOsd();
        } else if (chatOverlayControlsRef.current?.isOverlayContainerFocused()) {
          (document.activeElement as HTMLElement | null)?.blur();
        } else {
          cur.onBack();
        }
      },
      togglePlay: () => setIsPlaying((p) => !p),
      toggleMute: () => setIsMuted((m) => !m),
      cycleChatMode: () => remoteStateRef.current.cycleChatMode(),
      toggleOverlaySettings: () => {
        revealOsd(false);
        setShowOverlaySettings((prev) => !prev);
        setShowChannelsSidebar(false);
        setShowVolumeSlider(false);
        setShowChatModeMenu(false);
        setShowQualityMenu(false);
      },
      toggleChatLayoutEdit: () => {
        const chatControls = chatOverlayControlsRef.current;
        if (!chatControls) return;
        if (chatControls.isEditingLayout()) {
          chatControls.exitLayoutEdit(true);
        } else {
          lastDrawerRef.current = null;
          closeAllMenus();
          chatControls.enterLayoutEdit();
        }
      },
      toggleQualityMenu: () => {
        revealOsd(false);
        setShowQualityMenu((prev) => !prev);
        setShowChannelsSidebar(false);
        setShowVolumeSlider(false);
        setShowChatModeMenu(false);
        setShowOverlaySettings(false);
      },
      toggleOsd: () => {
        if (remoteStateRef.current.showOsd) {
          hideOsd();
        } else {
          revealOsd(true);
        }
      },
      beforeSpatialMove: (direction: SpatialDirection) => {
        const chatControls = chatOverlayControlsRef.current;
        const curState = remoteStateRef.current;
        if (curState.notificationMenuOpen) {
          return false;
        }

        const curOpenMenu =
          curState.showChannelsSidebar ||
          curState.showVolumeSlider ||
          curState.showChatModeMenu ||
          curState.showOverlaySettings ||
          curState.showQualityMenu;

        // 1. Lock D-Pad/Arrow keys to moving or resizing the chat overlay while layout editor is active
        if (chatControls?.isEditingLayout()) {
          return chatControls.nudgeLayout(direction);
        }

        // 2. When any player drawer or popover (including the left channels tab) is open,
        // let spatial navigation move freely inside that dialog scope without OSD interception.
        if (curOpenMenu) {
          if (curState.showOsd) {
            setOsdActivityNonce((n) => n + 1);
          }
          return false;
        }

        const activeEl = document.activeElement as HTMLElement | null;
        const focusedArea: PlayerNavSnapshot['focusedArea'] =
          activeEl?.closest('[data-testid="chat-event-action-btn"]')
            ? 'chat-event-action'
            : activeEl?.closest('[data-testid="chat-event-dismiss-btn"]')
              ? 'chat-event-dismiss'
              : chatControls?.isOverlayContainerFocused()
                ? 'chat-overlay-box'
                : chatControls?.isScrollPausedBtnFocused()
                  ? 'chat-scroll-paused'
                  : activeEl?.closest('[data-testid="chat-emoji-toggle-btn"]')
                    ? 'chat-emoji-btn'
                    : chatControls?.isInComposerWithoutPicker()
                      ? 'chat-composer'
                      : chatControls?.isInsideChatPanel()
                        ? 'chat-panel'
                        : activeEl?.closest('[data-testid="pinned-live-pill"]')
                          ? 'floating-pill'
                          : activeEl?.closest('[data-testid="update-restart-banner"]')
                            ? 'top-banner'
                            : activeEl && topOsdRef.current?.contains(activeEl)
                              ? 'osd-top'
                              : activeEl && bottomOsdRef.current?.contains(activeEl)
                                ? 'osd-bottom'
                                : 'none';

        const focusedControl: PlayerNavSnapshot['focusedControl'] =
          activeEl === playBtnRef.current
            ? 'play'
            : activeEl === liveSyncBtnRef.current
              ? 'live'
              : activeEl === volumeBtnRef.current
                ? 'volume'
                : activeEl === chatModeBtnRef.current
                  ? 'chat-mode'
                  : activeEl === overlayBtnRef.current
                    ? 'overlay'
                    : activeEl === qualityBtnRef.current
                      ? 'quality'
                      : activeEl === backBtnRef.current
                        ? 'back'
                        : activeEl === channelsTabBtnRef.current
                          ? 'channels-tab'
                          : activeEl === followBtnRef.current
                            ? 'follow'
                            : activeEl === avatarBtnRef.current
                              ? 'channel-card'
                              : null;

        const hasFloatingPill = Boolean(
          document.querySelector('[data-testid="pinned-live-pill"]')
        );
        const hasChannelCardBtn = Boolean(avatarBtnRef.current);

        const intent = resolvePlayerNavIntent(direction, {
          osdVisible: curState.showOsd,
          hasOpenModal: false,
          hasOpenMenu: curOpenMenu,
          chatMode: curState.chatMode,
          chatLayoutEditing: Boolean(chatControls?.isEditingLayout()),
          isScrollPaused: Boolean(chatControls?.isScrollPaused()),
          hasTopChatBanner: Boolean(chatControls?.hasTopBanner()),
          focusedArea,
          focusedControl,
          hasFloatingPill,
          hasChannelCardBtn,
        });

        if (intent.kind === 'wake-osd') {
          revealOsd(true);
          return true;
        }

        if (focusedArea === 'none' && direction === 'ArrowUp') {
          revealOsd(true);
          return true;
        }

        if (intent.kind === 'stay') {
          return true;
        }

        if (intent.kind === 'focus-target') {
          const focusControlEl = (el: HTMLElement | null) => {
            if (!el) return false;
            setShowOsd(true);
            setOsdActivityNonce((n) => n + 1);
            try {
              document.documentElement.dataset.inputMode = 'remote';
            } catch {
              // ignore
            }
            el.focus({ preventScroll: true });
            return true;
          };

          switch (intent.target) {
            case 'chat-overlay-box':
              if (curState.showOsd) {
                setOsdActivityNonce((n) => n + 1);
              }
              return Boolean(chatControls?.selectOverlayContainer());
            case 'chat-event-action':
              return Boolean(chatControls?.focusBannerActionBtn());
            case 'chat-scroll-paused':
              return Boolean(chatControls?.focusScrollPausedBtn());
            case 'chat-input': {
              if (chatControls?.focusChatInput()) {
                return true;
              }
              return focusControlEl(followBtnRef.current);
            }
            case 'floating-pill': {
              const livePill = document.querySelector<HTMLElement>(
                '[data-testid="pinned-live-pill"]'
              );
              return focusControlEl(livePill);
            }
            case 'quality': {
              if (!curState.showOsd) {
                setShowOsd(true);
                setOsdActivityNonce((n) => n + 1);
                window.setTimeout(() => {
                  qualityBtnRef.current?.focus({ preventScroll: true });
                }, 30);
                return true;
              }
              return focusControlEl(qualityBtnRef.current);
            }
            case 'back':
              return focusControlEl(backBtnRef.current);
            case 'channels-tab':
              return focusControlEl(channelsTabBtnRef.current);
            case 'follow':
              return focusControlEl(followBtnRef.current);
            case 'channel-card':
              return focusControlEl(avatarBtnRef.current);
            case 'play':
              return focusControlEl(playBtnRef.current);
            case 'live':
              return focusControlEl(liveSyncBtnRef.current);
            case 'volume':
              return focusControlEl(volumeBtnRef.current);
            case 'overlay':
              return focusControlEl(overlayBtnRef.current);
          }
        }

        if (
          (focusedArea === 'floating-pill' || focusedArea === 'top-banner') &&
          !curState.showOsd
        ) {
          setShowOsd(true);
          setOsdActivityNonce((n) => n + 1);
          if (direction === 'ArrowUp' || direction === 'ArrowDown') {
            window.setTimeout(() => {
              const targetBtn =
                direction === 'ArrowUp' ? backBtnRef.current : playBtnRef.current;
              targetBtn?.focus({ preventScroll: true });
            }, 25);
            return true;
          }
        } else if (curState.showOsd) {
          setOsdActivityNonce((n) => n + 1);
        }
        return false;
      },
      beforeSpatialActivate: () => {
        const chatControls = chatOverlayControlsRef.current;
        if (chatControls?.isEditingLayout()) {
          chatControls.toggleLayoutSubMode();
          return true;
        }
        if (chatControls?.isOverlayContainerFocused()) {
          chatControls.enterLayoutEdit();
          return true;
        }
        return false;
      },
    });
    return () => onRegisterRemoteControls(null);
  }, [onRegisterRemoteControls, closeAllMenus, hideOsd, revealOsd]);

  // Auto-focus open drawers/inline chat menu and restore focus cleanly to their trigger icon when closed
  useEffect(() => {
    const activeDrawer = showChannelsSidebar
      ? 'channelsSidebar'
      : showVolumeSlider
        ? 'volume'
        : showChatModeMenu
          ? 'chatMode'
          : showOverlaySettings
            ? 'overlay'
            : showQualityMenu
              ? 'quality'
              : null;

    if (activeDrawer) {
      lastDrawerRef.current = activeDrawer;
      const timer = window.setTimeout(() => {
        if (activeDrawer === 'chatMode') {
          const inlineMenu = stageRef.current?.querySelector<HTMLElement>(
            '[data-testid="chat-mode-inline-menu"]'
          );
          const target =
            inlineMenu?.querySelector<HTMLElement>('[data-tv-autofocus="true"]') ??
            inlineMenu?.querySelector<HTMLElement>('.tv-focusable');
          target?.focus({ preventScroll: true });
          return;
        }
        if (activeDrawer === 'channelsSidebar') {
          const sidebarEl = stageRef.current?.querySelector<HTMLElement>(
            '[data-testid="channel-sidebar"]'
          );
          const firstChannelOrControl =
            sidebarEl?.querySelector<HTMLElement>(
              '[data-testid^="sidebar-pinned-item-"], [data-testid^="sidebar-followed-item-"], [data-testid^="sidebar-mini-item-"], [data-testid^="sidebar-suggested-item-"]'
            ) ??
            sidebarEl?.querySelector<HTMLElement>('[data-tv-autofocus="true"]') ??
            sidebarEl?.querySelector<HTMLElement>('.tv-focusable');
          firstChannelOrControl?.focus({ preventScroll: true });
          return;
        }
        const dialog = stageRef.current?.querySelector<HTMLElement>('[role="dialog"]');
        const target =
          dialog?.querySelector<HTMLElement>('[data-tv-autofocus="true"]') ??
          dialog?.querySelector<HTMLElement>('.tv-focusable');
        target?.focus({ preventScroll: true });
      }, 20);
      return () => window.clearTimeout(timer);
    }

    if (lastDrawerRef.current && showOsd) {
      const prev = lastDrawerRef.current;
      lastDrawerRef.current = null;
      if (chatOverlayControlsRef.current?.isEditingLayout()) {
        return undefined;
      }
      const returnBtn =
        prev === 'channelsSidebar'
          ? channelsTabBtnRef.current
          : prev === 'volume'
            ? volumeBtnRef.current
            : prev === 'chatMode'
              ? chatModeBtnRef.current
              : prev === 'overlay'
                ? overlayBtnRef.current
                : prev === 'quality'
                  ? qualityBtnRef.current
                  : playBtnRef.current;
      const timer = window.setTimeout(() => {
        if (chatOverlayControlsRef.current?.isEditingLayout()) return;
        returnBtn?.focus({ preventScroll: true });
      }, 20);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [
    showChannelsSidebar,
    showVolumeSlider,
    showChatModeMenu,
    showOverlaySettings,
    showQualityMenu,
    showOsd,
  ]);

  // Keyboard shortcuts & OSD activity tracking inside Fullscreen Watch view
  useEffect(() => {
    if (isPip || hasOpenModal) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      try {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            (target.tagName === 'INPUT' &&
              (target as HTMLInputElement).type !== 'range' &&
              (target as HTMLInputElement).type !== 'checkbox'))
        ) {
          return;
        }

        if (remoteStateRef.current.showOsd) {
          setOsdActivityNonce((n) => n + 1);
        }

        if (e.key === ' ') {
          if (
            target &&
            (target.tagName === 'BUTTON' ||
              (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'checkbox'))
          ) {
            return;
          }
          e.preventDefault();
          setIsPlaying((p) => !p);
          revealOsd(false);
        } else if (e.key.toLowerCase() === 'b') {
          if (remoteStateRef.current.showChannelsSidebar) {
            e.preventDefault();
            e.stopPropagation();
            setShowChannelsSidebar(false);
          }
        } else if (e.key.toLowerCase() === 'm') {
          setIsMuted((m) => !m);
        } else if (e.key.toLowerCase() === 'c') {
          remoteStateRef.current.cycleChatMode();
        }
      } catch (error: unknown) {
        logOperationError('player.keyboardShortcut', error, { key: e.key });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPip, hasOpenModal, revealOsd, setIsMuted]);

  const handleVideoViewportMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isPip) return;
    const dx = Math.abs(e.clientX - lastMousePosRef.current.x);
    const dy = Math.abs(e.clientY - lastMousePosRef.current.y);
    if (dx > 8 || dy > 8) {
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      if (!showOsd) {
        setShowOsd(true);
      }
      setOsdActivityNonce((n) => n + 1);
    }
  };

  const handleVideoViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isPip) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        '[data-testid="chat-overlay-panel"], [role="dialog"], [data-testid="player-osd-top"], [data-testid="player-osd-bottom"]'
      )
    ) {
      setOsdActivityNonce((n) => n + 1);
      return;
    }
    if (!showOsd) {
      revealOsd(false);
    } else if (!hasOpenMenu) {
      hideOsd();
    } else {
      closeAllMenus();
    }
  };

  const activeVod = vod ?? null;
  const pipLeftInsetPx = resolvePipSidebarInsetPx(sidebarSettings, viewportSize.width);
  const pipBounds = isPip
    ? resolvePipBounds({
        viewportWidth: viewportSize.width,
        viewportHeight: viewportSize.height,
        position: pipPosition,
        leftInsetPx: pipLeftInsetPx,
      })
    : null;
  const currentPipScale = clampPipScale(pipPosition?.scale ?? DEFAULT_PIP_SCALE);
  const isCustomPipPos =
    Boolean(pipPosition) &&
    (Math.abs((pipPosition?.xRatio ?? DEFAULT_PIP_POSITION.xRatio) - DEFAULT_PIP_POSITION.xRatio) >
      0.015 ||
      Math.abs((pipPosition?.yRatio ?? DEFAULT_PIP_POSITION.yRatio) - DEFAULT_PIP_POSITION.yRatio) >
        0.015 ||
      Math.abs(currentPipScale - DEFAULT_PIP_SCALE) > 0.02);

  const startPipDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!isPip || e.button !== 0 || !pipBounds) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = pipBounds.left;
    const startTop = pipBounds.top;
    const startScale = pipBounds.scale;
    let moved = false;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 5) {
        moved = true;
        didDragPipRef.current = true;
        setIsDraggingPip(true);
      }
      if (moved) {
        const nextPos = pipPixelsToRatio({
          leftPx: startLeft + dx,
          topPx: startTop + dy,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          leftInsetPx: resolvePipSidebarInsetPx(sidebarSettings, window.innerWidth),
          scale: startScale,
        });
        pipPositionRef.current = nextPos;
        onChangePipPositionRef.current?.(nextPos);
      }
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      setIsDraggingPip(false);
      if (moved) {
        window.setTimeout(() => {
          didDragPipRef.current = false;
        }, 120);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const startPipResizeDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!isPip || e.button !== 0 || !pipBounds) return;
    e.stopPropagation();
    const startX = e.clientX;
    const startScale = pipBounds.scale;
    const baseWidth = pipBounds.width / startScale;

    setIsDraggingPip(true);
    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const nextScale = clampPipScale(startScale + dx / Math.max(240, baseWidth));
      const base = pipPositionRef.current ?? DEFAULT_PIP_POSITION;
      const nextPos: PipPosition = {
        xRatio: base.xRatio,
        yRatio: base.yRatio,
        scale: nextScale,
      };
      pipPositionRef.current = nextPos;
      onChangePipPositionRef.current?.(nextPos);
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      setIsDraggingPip(false);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const liveMenuEvent = notificationMenuTarget?.event
    ? recentEventsById[notificationMenuTarget.event.id] ?? notificationMenuTarget.event
    : notificationMenuTarget?.message?.eventId
      ? recentEventsById[notificationMenuTarget.message.eventId] ?? null
      : null;
  const resolvedMenuTarget: NotificationMenuTarget | null = notificationMenuTarget
    ? {
        event: liveMenuEvent,
        message: notificationMenuTarget.message ?? null,
      }
    : null;

  return (
    <section
      ref={stageRef}
      role={isPip ? 'region' : undefined}
      aria-label={isPip ? `Mini player: ${channel.displayName}` : `Watching ${channel.displayName}`}
      data-testid={isPip ? 'mini-player-pip' : 'player-stage'}
      data-tv-isolated-region={isPip ? 'pip' : undefined}
      data-player-mode={mode}
      data-chat-mode={chatSettings.mode}
      data-quality={quality}
      data-osd-visible={!isPip && showOsd ? 'true' : 'false'}
      data-live-sync-count={String(liveSyncNonce)}
      data-pip-move-mode={isPip && isPipMoveMode ? 'true' : undefined}
      data-pip-scale={isPip && pipBounds ? String(pipBounds.scale) : undefined}
      style={
        isPip && pipBounds
          ? {
              left: `${pipBounds.left}px`,
              top: `${pipBounds.top}px`,
              width: `${pipBounds.width}px`,
              height: `${pipBounds.height}px`,
            }
          : undefined
      }
      className={`fixed z-40 flex overflow-clip select-none transition-[width,height,left,top,border-radius,box-shadow] duration-200 ease-out ${
        isDraggingPip || isPipMoveMode ? 'ring-2 ring-[#7C5CFF]' : ''
      } ${
        isPip
          ? `flex-col rounded-xl bg-[#111620] border shadow-[0_20px_50px_rgba(0,0,0,0.75)] ${
              isPipMoveMode ? 'border-[#7C5CFF] ring-2 ring-[#7C5CFF]/60' : 'border-white/15'
            }`
          : 'flex-row left-0 top-0 w-screen h-screen rounded-none bg-[#05070B]'
      }`}
    >
      {/* Main 1080p HLS Video Viewport (preserved DOM node across Fullscreen <-> PiP transitions) */}
      <div
        className={`relative isolate flex-1 min-w-0 min-h-0 overflow-clip bg-black ${
          isPip ? 'group w-full' : 'h-full'
        }`}
        onMouseMove={handleVideoViewportMouseMove}
        onClick={handleVideoViewportClick}
      >
        <HlsVideoPlayer
          channelLogin={channel.login}
          displayName={channel.displayName}
          poster={activeVod?.thumbnailUrl || channel.thumbnail}
          quality={quality}
          vodId={activeVod?.id ?? null}
          vodTitle={activeVod?.title ?? null}
          isPlaying={isPlaying}
          isMuted={isMuted}
          volume={volume}
          showOsd={!isPip && showOsd}
          compact={isPip}
          lowLatencyMode={lowLatencyMode}
          showVideoStats={showVideoStats}
          streamOffsetPercent={
            !isPip && chatSettings.mode === 'fullscreen-docked' ? streamOffsetPercent : 0
          }
          liveSyncNonce={liveSyncNonce}
          onLiveSyncStateChange={setIsSyncingLive}
          onMuteChange={setIsMuted}
          onPlaybackChange={setIsPlaying}
          onBack={onBack}
          onResolutionDetected={setDetectedRes}
        />

        {raidNotice && (
          <div
            role="status"
            aria-live="polite"
            data-testid="player-raid-notice"
            className={`pointer-events-none absolute z-40 rounded-lg bg-[#11151E]/92 border border-[#7C5CFF]/60 backdrop-blur-md shadow-2xl text-white ${
              isPip
                ? 'top-11 left-2 right-2 px-2.5 py-1.5 text-[11px]'
                : 'top-6 left-1/2 -translate-x-1/2 px-4 py-2 text-sm'
            }`}
            style={
              !isPip && fullscreenDockedReserveRight
                ? { left: `calc((100% - ${fullscreenDockedReserveRight}) / 2)` }
                : undefined
            }
          >
            <div className="flex items-center justify-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-[#7C5CFF] shrink-0" aria-hidden="true" />
              <span className="truncate font-medium">
                {raidNotice.fromName} raided into <span className="font-semibold text-[#C4B5FD]">{raidNotice.toName}</span>
                {!isPip && typeof raidNotice.viewerCount === 'number' && raidNotice.viewerCount > 0
                  ? ` · ${formatViewerCount(raidNotice.viewerCount)} viewers`
                  : ''}
              </span>
            </div>
          </div>
        )}

        {isPip && (
          <>
            <div
              aria-hidden="true"
              data-testid="pip-drag-surface"
              onPointerDown={startPipDrag}
              onClick={() => {
                if (didDragPipRef.current) return;
                onExpandFromPip?.();
              }}
              className={`absolute inset-0 z-10 bg-black/0 hover:bg-black/20 transition-colors ${
                isDraggingPip ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            />

            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-14 z-20 bg-gradient-to-b from-black/75 via-black/25 to-transparent"
            />

            {/* Top-left Controller Key Prompt (Y button by default) indicating the button to focus/select PiP */}
            <div className="pointer-events-none absolute top-2.5 left-2.5 z-30 flex items-center gap-1.5">
              <KeyPromptBadge
                action="actionY"
                bindings={gamepadBindings}
                size="sm"
                testId="pip-key-prompt-y"
              />
            </div>

            <div
              data-testid="pip-top-controls"
              className="absolute top-2 right-2 z-30 flex items-center gap-1 [transform:translateZ(0)]"
            >
              {isPipMoveMode && (
                <>
                  <button
                    type="button"
                    data-testid="pip-edit-submode-toggle"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPipEditSubMode((prev) => (prev === 'move' ? 'resize' : 'move'));
                    }}
                    aria-label={`Switch PiP arrow mode (currently ${pipEditSubMode})`}
                    title="Toggle Arrows between Move and Resize"
                    className="tv-focusable inline-flex items-center px-2 h-8 rounded-full bg-black/85 hover:bg-[#7C5CFF] border border-white/25 text-[11px] font-semibold text-white shadow-lg transition-colors"
                  >
                    {pipEditSubMode === 'move' ? 'Arrows: Move' : 'Arrows: Resize'}
                  </button>

                  <button
                    type="button"
                    data-testid="pip-resize-smaller-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextPos = stepPipScale(pipPositionRef.current, -0.12);
                      pipPositionRef.current = nextPos;
                      onChangePipPosition?.(nextPos);
                    }}
                    aria-label="Make mini player smaller"
                    title="Make mini player smaller (-)"
                    className="tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/85 hover:bg-[#7C5CFF] border border-white/25 text-white shadow-lg transition-colors"
                  >
                    <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    data-testid="pip-resize-larger-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextPos = stepPipScale(pipPositionRef.current, 0.12);
                      pipPositionRef.current = nextPos;
                      onChangePipPosition?.(nextPos);
                    }}
                    aria-label="Make mini player larger"
                    title="Make mini player larger (+)"
                    className="tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/85 hover:bg-[#7C5CFF] border border-white/25 text-white shadow-lg transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </>
              )}

              {isCustomPipPos && onChangePipPosition && (
                <button
                  type="button"
                  data-testid="pip-reset-pos-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChangePipPosition(null);
                    setIsPipMoveMode(false);
                    setPipEditSubMode('move');
                  }}
                  aria-label="Reset mini player position and size"
                  title="Reset to bottom-left default size"
                  className="tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/80 hover:bg-white/20 border border-white/25 text-white shadow-lg transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                data-testid="pip-move-btn"
                onPointerDown={startPipDrag}
                onClick={(e) => {
                  e.stopPropagation();
                  if (didDragPipRef.current) return;
                  setIsPipMoveMode((prev) => {
                    const next = !prev;
                    if (!next) setPipEditSubMode('move');
                    return next;
                  });
                }}
                aria-pressed={isPipMoveMode}
                aria-label="Move or resize mini player"
                title="Move or resize mini player"
                className={`tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-full border shadow-lg transition-colors ${
                  isPipMoveMode || isDraggingPip
                    ? 'bg-[#7C5CFF] border-[#C4B5FD] text-white'
                    : 'bg-black/80 hover:bg-[#7C5CFF] border-white/25 text-white'
                }`}
              >
                <Move className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                data-testid="pip-expand-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onExpandFromPip?.();
                }}
                aria-label={`Return to ${channel.displayName} fullscreen`}
                title="Return to fullscreen"
                className="tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/80 hover:bg-[#7C5CFF] border border-white/25 text-white shadow-lg transition-colors"
              >
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                data-testid="pip-close-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onClosePip?.();
                }}
                aria-label="Close mini player"
                title="Close mini player"
                className="tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/80 hover:bg-rose-600 border border-white/25 text-white shadow-lg transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {isPipMoveMode && (
              <div
                data-testid="pip-resize-handle"
                onPointerDown={startPipResizeDrag}
                title="Drag to resize mini player"
                className="absolute bottom-1.5 right-1.5 z-30 w-5 h-5 rounded-md bg-[#7C5CFF] border border-white/40 cursor-nwse-resize flex items-center justify-center shadow-lg"
              >
                <span className="w-2 h-2 border-r-2 border-b-2 border-white" />
              </div>
            )}
          </>
        )}

        {/* Top 10-Foot OSD Header Bar (auto-hides after inactivity; Up / Start brings it back) */}
        {!isPip && (
          <div
            ref={topOsdRef}
            data-testid="player-osd-top"
            aria-hidden={!showOsd}
            className={`absolute top-0 left-0 z-10 flex items-start justify-between gap-6 p-6 transition-opacity duration-300 ${
              showOsd ? 'opacity-100 visible' : 'opacity-0 invisible pointer-events-none'
            }`}
            style={{
              right:
                !activeVod && fullscreenDockedReserveRight
                  ? fullscreenDockedReserveRight
                  : !activeVod && isTopRightOverlayCollision(chatSettings)
                    ? `max(324px, calc(${chatSettings.widthPercent}% + 24px))`
                    : '0px',
            }}
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex items-center gap-2 shrink-0">
                <button
                  ref={backBtnRef}
                  type="button"
                  data-testid="player-back-btn"
                  onClick={onBack}
                  aria-label="Back to Browse"
                  title="Minimize to mini player"
                  className="tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-lg bg-black/70 hover:bg-black/90 border border-white/15 text-white shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" aria-hidden="true" />
                </button>

                <button
                  ref={channelsTabBtnRef}
                  type="button"
                  data-testid="player-channels-tab-btn"
                  onClick={() => {
                    setShowChannelsSidebar((prev) => !prev);
                    setShowVolumeSlider(false);
                    setShowChatModeMenu(false);
                    setShowOverlaySettings(false);
                    setShowQualityMenu(false);
                  }}
                  aria-expanded={showChannelsSidebar}
                  aria-label="Open channels sidebar"
                  title="Channels"
                  className={`tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-lg border text-white shrink-0 ${
                    showChannelsSidebar
                      ? 'bg-[#7C5CFF] border-[#7C5CFF]'
                      : 'bg-black/70 hover:bg-black/90 border-white/15'
                  }`}
                >
                  <PanelLeft className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>

              <div className="min-w-0">
                <div className="flex items-center flex-wrap gap-x-2.5 gap-y-0.5 text-xs font-mono tabular-nums text-slate-300">
                  <span
                    className={`font-semibold ${
                      activeVod ? 'text-[#A78BFA]' : 'text-rose-400'
                    }`}
                  >
                    {activeVod ? 'VOD' : 'LIVE'}
                  </span>
                  {(() => {
                    const uptimeLabel = !activeVod
                      ? resolveStreamUptimeLabel(
                          { startedAt: effectiveStartedAt, uptime: effectiveUptimeRaw },
                          uptimeNowMs
                        )
                      : null;
                    if (!uptimeLabel) return null;
                    return (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          data-testid="player-stream-uptime"
                          title="Stream uptime"
                          className="text-slate-200"
                        >
                          {uptimeLabel}
                        </span>
                      </>
                    );
                  })()}
                  <span aria-hidden="true">·</span>
                  <span>{activeVod ? activeVod.gameName || channel.category : channel.category}</span>
                  {!activeVod && channel.viewers > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatViewerCount(channel.viewers)} viewers</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    {quality === 'auto' ? (
                      detectedRes ? `Auto (${detectedRes})` : 'Auto'
                    ) : (
                      <>
                        <Lock className="w-3 h-3 text-[#C4B5FD]" aria-hidden="true" />
                        <span>{detectedRes || quality}</span>
                      </>
                    )}
                  </span>
                </div>
                <h1 className="text-xl lg:text-2xl font-semibold text-white truncate mt-1">
                  {channel.displayName} — {activeVod ? activeVod.title : channel.title}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                ref={followBtnRef}
                type="button"
                data-testid="player-follow-btn"
                data-followed={isFollowed ? 'true' : 'false'}
                onClick={() => {
                  if (isFollowed) {
                    if (onRequestUnfollow) {
                      onRequestUnfollow(channel);
                    } else {
                      onToggleFollow(channel);
                    }
                  } else {
                    onToggleFollow(channel);
                  }
                }}
                aria-label={isFollowed ? `Following ${channel.displayName} (click to unfollow)` : `Follow ${channel.displayName}`}
                title={isFollowed ? `Following ${channel.displayName}` : `Follow ${channel.displayName}`}
                className={`tv-focusable inline-flex items-center justify-center rounded-lg border shrink-0 ${
                  isFollowed
                    ? 'w-11 h-11 bg-[#7C5CFF]/18 hover:bg-[#7C5CFF]/28 border-[#7C5CFF]/65 text-[#7C5CFF]'
                    : 'gap-2 px-4 py-2.5 bg-black/70 hover:bg-black/90 border-white/15 text-sm font-medium text-white whitespace-nowrap'
                }`}
              >
                <Heart
                  className={
                    isFollowed
                      ? 'w-5 h-5 fill-[#7C5CFF] text-[#7C5CFF]'
                      : 'w-4 h-4 fill-none text-white'
                  }
                  aria-hidden="true"
                />
                {!isFollowed && <span>Follow</span>}
              </button>

              {onInspectChannel && (
                <button
                  ref={avatarBtnRef}
                  type="button"
                  data-testid="player-channel-card-btn"
                  onClick={() =>
                    onInspectChannel({
                      ...channel,
                      ...(effectiveAvatarUrl && !channel.avatarUrl
                        ? { avatarUrl: effectiveAvatarUrl }
                        : {}),
                      ...(effectiveStartedAt && !channel.startedAt
                        ? { startedAt: effectiveStartedAt }
                        : {}),
                    })
                  }
                  aria-label={`Open ${channel.displayName} channel card`}
                  title={`${channel.displayName} channel info`}
                  className="tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-full border border-white/20 bg-black/70 hover:bg-black/90 hover:border-[#7C5CFF]/80 overflow-hidden shrink-0 transition-colors"
                >
                  {effectiveAvatarUrl && !avatarLoadFailed ? (
                    <img
                      src={effectiveAvatarUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarLoadFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span
                      className="w-full h-full flex items-center justify-center text-sm font-bold text-white"
                      style={{ backgroundColor: channel.accentColor || '#7C5CFF' }}
                      aria-hidden="true"
                    >
                      {channel.displayName.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Left Channels Sidebar Drawer (slides smoothly in/out from top-left tab icon) */}
        {!isPip && (
          <div
            data-testid="player-channels-drawer"
            data-open={showChannelsSidebar ? 'true' : 'false'}
            aria-hidden={!showChannelsSidebar}
            inert={!showChannelsSidebar ? true : undefined}
            className={`absolute inset-0 z-30 flex overflow-hidden ${
              showChannelsSidebar ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <div
              data-testid="player-channels-backdrop"
              className={`absolute inset-0 bg-black/50 transition-opacity duration-300 ease-out ${
                showChannelsSidebar ? 'opacity-100' : 'opacity-0'
              }`}
              onClick={(e) => {
                if (showChannelsSidebar) {
                  e.stopPropagation();
                  setShowChannelsSidebar(false);
                }
              }}
            />
            <div
              data-testid="player-channels-drawer-panel"
              className={`relative z-10 h-full shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${
                showChannelsSidebar ? 'translate-x-[0%]' : '-translate-x-full'
              }`}
            >
              <ChannelSidebar
                pinnedChannels={pinnedChannels}
                followedLiveChannels={followedLiveChannels}
                suggestedChannels={suggestedChannels}
                pinnedLogins={pinnedLogins}
                followedLogins={followedLogins}
                sidebarSettings={sidebarSettings}
                gamepadBindings={gamepadBindings}
                pinLimitNotice={pinLimitNotice}
                embeddedInPlayer
                drawerOpen={showChannelsSidebar}
                onClose={() => setShowChannelsSidebar(false)}
                onToggleMinimize={
                  onUpdateSidebarSettings
                    ? () => onUpdateSidebarSettings({ minimized: !sidebarSettings.minimized })
                    : undefined
                }
                onSelectChannel={(ch) => {
                  onSelectChannel(ch);
                  setShowChannelsSidebar(false);
                }}
                onInspectChannel={onInspectChannel}
                onTogglePin={onTogglePin}
                onToggleFollow={onToggleFollow}
                onResizeWidth={onResizeSidebar}
              />
            </div>
          </div>
        )}

        {/* Translucent Overlay Chat (when mode === 'overlay') */}
        {!isPip && chatSettings.mode === 'overlay' && (
          <ChatOverlay
            channelName={channel.login}
            channelDisplayName={channel.displayName}
            messages={messages}
            settings={chatSettings}
            bttvCount={bttvCount}
            quickEmotes={allEmotes}
            globalBttvEmotes={globalBttvEmotes}
            channelBttvEmotes={channelBttvEmotes}
            followedChannels={followedLiveChannels}
            pinnedChannels={pinnedChannels}
            badgeLookup={badgeLookup}
            ircState={ircState}
            ircAuthMode={ircAuthMode}
            signedInUser={signedInUser}
            emoteReloadNonce={emoteReloadNonce}
            osdVisible={showOsd}
            topEvent={topEvent}
            recentEventsById={recentEventsById}
            onDismissTopEvent={dismissTopEvent}
            onOpenNotificationMenu={setNotificationMenuTarget}
            onSendLocalMessage={sendLocalMessage}
            onUpdateSettings={onUpdateChatSettings}
            onRegisterControls={handleRegisterChatControls}
            onLayoutEditChange={setIsChatLayoutEditing}
          />
        )}

        {/* Single Unified Volume Slider (opened from speaker button OR transiently by volume shortcuts) */}
        {((!isPip && showOsd && showVolumeSlider) || showVolumeHud) && (
          <div
            role={showVolumeSlider ? 'dialog' : 'status'}
            aria-live={showVolumeSlider ? undefined : 'polite'}
            aria-label="Volume Controls"
            data-testid="player-volume-hud"
            data-volume-value={String(isMuted ? 0 : volume)}
            className={`absolute z-40 rounded-xl bg-[#11151E]/95 border border-white/15 backdrop-blur-md shadow-2xl transition-all duration-200 ${
              isPip
                ? 'bottom-2 left-2 right-2 p-2.5 pointer-events-none'
                : `${showOsd ? 'bottom-24' : 'bottom-8'} left-6 w-72 p-4 ${
                    showVolumeSlider ? '' : 'pointer-events-none'
                  }`
            }`}
          >
            {!isPip && (
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-semibold text-white">Audio Volume</span>
                {showVolumeSlider && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowVolumeSlider(false);
                      setShowVolumeHud(false);
                    }}
                    aria-label="Close volume slider"
                    className="tv-focusable p-1 rounded text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            <div className={`flex items-center ${isPip ? 'gap-2' : 'gap-3'}`}>
              <button
                type="button"
                tabIndex={showVolumeSlider ? 0 : -1}
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                className={`${showVolumeSlider ? 'tv-focusable' : ''} inline-flex items-center justify-center ${
                  isPip ? 'w-7 h-7' : 'w-9 h-9'
                } rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white shrink-0`}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              <label htmlFor="player-volume" className="sr-only">
                Volume level
              </label>
              <input
                id="player-volume"
                data-tv-autofocus={showVolumeSlider ? 'true' : undefined}
                tabIndex={showVolumeSlider ? 0 : -1}
                type="range"
                min={0}
                max={100}
                step={1}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setVolume(next);
                  setIsMuted(next === 0);
                }}
                className={`${showVolumeSlider ? 'tv-focusable' : ''} flex-1 accent-[#7C5CFF] rounded`}
              />

              <span className="font-mono tabular-nums text-xs text-slate-300 w-9 text-right shrink-0">
                {isMuted ? 0 : volume}%
              </span>
            </div>
          </div>
        )}

        {/* Overlay Settings Drawer (closed by default; opened from icon-only Sliders button) */}
        {!isPip && showOsd && showOverlaySettings && (
          <div
            role="dialog"
            aria-label="Chat Overlay Settings"
            className="absolute bottom-24 right-6 z-30 w-96 rounded-xl bg-[#11151E]/95 border border-white/15 backdrop-blur-md p-5 shadow-2xl"
            style={
              fullscreenDockedReserveRight
                ? { right: `calc(${fullscreenDockedReserveRight} + 24px)` }
                : undefined
            }
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-white">Chat Overlay Settings</h2>
              <button
                type="button"
                onClick={() => setShowOverlaySettings(false)}
                aria-label="Close overlay settings"
                className="tv-focusable p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-4 text-sm">
              <div>
                <div className="flex items-center justify-between text-slate-300 mb-1.5">
                  <label htmlFor="chat-opacity-slider">Backdrop Opacity</label>
                  <span className="font-mono tabular-nums text-xs text-slate-400">
                    {chatSettings.opacity}%
                  </span>
                </div>
                <MenuRangeSlider
                  id="chat-opacity-slider"
                  autoFocus
                  min={20}
                  max={95}
                  step={5}
                  value={chatSettings.opacity}
                  onChange={(val) => onUpdateChatSettings({ opacity: val })}
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-slate-300 mb-1.5">
                  <label htmlFor="chat-width-slider">Overlay Width</label>
                  <span className="font-mono tabular-nums text-xs text-slate-400">
                    {Math.round(chatSettings.widthPercent)}%
                  </span>
                </div>
                <MenuRangeSlider
                  id="chat-width-slider"
                  min={MIN_OVERLAY_WIDTH_PCT}
                  max={MAX_OVERLAY_WIDTH_PCT}
                  step={1}
                  value={chatSettings.widthPercent}
                  onChange={(val) => onUpdateChatSettings({ widthPercent: val })}
                />
              </div>

              {chatSettings.mode === 'fullscreen-docked' && (
                <div>
                  <div className="flex items-center justify-between text-slate-300 mb-1.5">
                    <label htmlFor="player-stream-offset-slider">
                      Stream Position (Left / Right)
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-xs text-slate-400">
                        {streamOffsetPercent === 0
                          ? 'Centered'
                          : streamOffsetPercent < 0
                            ? `${Math.abs(streamOffsetPercent)}% Left`
                            : `${streamOffsetPercent}% Right`}
                      </span>
                      {streamOffsetPercent !== 0 && (
                        <button
                          type="button"
                          data-testid="player-stream-offset-center-btn"
                          onClick={() => onUpdateChatSettings({ streamOffsetPercent: 0 })}
                          className="tv-focusable px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-medium text-slate-200"
                        >
                          Center
                        </button>
                      )}
                    </div>
                  </div>
                  <MenuRangeSlider
                    id="player-stream-offset-slider"
                    testId="player-stream-offset-slider"
                    min={MIN_STREAM_OFFSET_PCT}
                    max={MAX_STREAM_OFFSET_PCT}
                    step={1}
                    value={streamOffsetPercent}
                    onChange={(val) =>
                      onUpdateChatSettings({
                        streamOffsetPercent: clampStreamOffsetPercent(val),
                      })
                    }
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between text-slate-300 mb-1.5">
                  <label htmlFor="player-chat-delay-slider">Chat Sync Delay</label>
                  <div className="flex items-center gap-1.5">
                    <span
                      data-testid="player-chat-delay-value"
                      className="font-mono tabular-nums text-xs text-slate-300"
                    >
                      {formatChatDelayLabel(chatDelaySeconds)}
                    </span>
                    {chatDelaySeconds > 0 && (
                      <button
                        type="button"
                        data-testid="player-chat-delay-reset-btn"
                        onClick={() => onUpdateChatSettings({ chatDelaySeconds: 0 })}
                        className="tv-focusable px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-medium text-slate-200"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="player-chat-delay-dec-btn"
                    aria-label="Decrease chat delay by 1 second"
                    onClick={() =>
                      onUpdateChatSettings({
                        chatDelaySeconds: clampChatDelaySeconds(chatDelaySeconds - 1),
                      })
                    }
                    className="tv-focusable px-2 py-1 rounded bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-mono text-slate-200 shrink-0"
                  >
                    -1s
                  </button>
                  <MenuRangeSlider
                    id="player-chat-delay-slider"
                    testId="player-chat-delay-slider"
                    min={MIN_CHAT_DELAY_SEC}
                    max={MAX_CHAT_DELAY_SEC}
                    step={CHAT_DELAY_STEP_SEC}
                    value={chatDelaySeconds}
                    onChange={(val) =>
                      onUpdateChatSettings({
                        chatDelaySeconds: clampChatDelaySeconds(val),
                      })
                    }
                    className="flex-1"
                  />
                  <button
                    type="button"
                    data-testid="player-chat-delay-inc-btn"
                    aria-label="Increase chat delay by 1 second"
                    onClick={() =>
                      onUpdateChatSettings({
                        chatDelaySeconds: clampChatDelaySeconds(chatDelaySeconds + 1),
                      })
                    }
                    className="tv-focusable px-2 py-1 rounded bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-mono text-slate-200 shrink-0"
                  >
                    +1s
                  </button>
                </div>
              </div>

              <div>
                <span className="block text-slate-300 mb-1.5">10-Foot Text Scale</span>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-white/5 border border-white/10">
                  {(['large', 'standard', 'compact'] as ChatFontSize[]).map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => onUpdateChatSettings({ fontSize: size })}
                      className={`tv-focusable py-1.5 text-xs font-medium rounded-md capitalize ${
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

              <div className="space-y-2.5 pt-2 border-t border-white/10">
                <label className="flex items-center justify-between cursor-pointer text-slate-200">
                  <span>Global Emotes (BTTV · 7TV · FFZ)</span>
                  <input
                    type="checkbox"
                    checked={chatSettings.enableBttvGlobal}
                    onChange={(e) =>
                      onUpdateChatSettings({ enableBttvGlobal: e.target.checked })
                    }
                    className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded"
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
                    className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer text-slate-200">
                  <span>Show Timestamps</span>
                  <input
                    type="checkbox"
                    checked={chatSettings.showTimestamps}
                    onChange={(e) =>
                      onUpdateChatSettings({ showTimestamps: e.target.checked })
                    }
                    className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded"
                  />
                </label>

                <div className="pt-1.5 space-y-1.5">
                  <button
                    type="button"
                    data-testid="player-force-reload-emotes-btn"
                    disabled={isReloadingEmotes}
                    onClick={() => {
                      if (onForceReloadEmotes) {
                        void onForceReloadEmotes();
                      } else {
                        reloadEmotes();
                      }
                    }}
                    className="tv-focusable w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/8 hover:bg-[#7C5CFF] border border-white/12 text-xs font-medium text-white transition-colors disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isReloadingEmotes ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {isReloadingEmotes ? 'Reloading Emotes...' : 'Force Reload Emotes (BTTV · 7TV)'}
                  </button>
                  {emoteReloadStatus && (
                    <p
                      role="status"
                      data-testid="player-reload-emotes-status"
                      className={`text-[11px] leading-snug rounded-md border px-2.5 py-1.5 ${
                        emoteReloadStatus.ok
                          ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                          : 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                      }`}
                    >
                      {emoteReloadStatus.message}
                    </p>
                  )}
                </div>

                {chatSettings.mode === 'overlay' && (
                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      data-testid="open-overlay-layout-editor-btn"
                      onClick={() => {
                        lastDrawerRef.current = null;
                        setShowOverlaySettings(false);
                        chatOverlayControlsRef.current?.enterLayoutEdit();
                      }}
                      className="tv-focusable flex-1 px-3 py-2 rounded-lg bg-[#7C5CFF]/20 hover:bg-[#7C5CFF]/35 border border-[#7C5CFF]/40 text-xs font-medium text-white"
                    >
                      Move &amp; Resize Overlay
                    </button>
                    {hasCustomOverlayGeometry(chatSettings) && (
                      <button
                        type="button"
                        data-testid="reset-overlay-geometry-btn"
                        onClick={() =>
                          onUpdateChatSettings({
                            widthPercent: 28,
                            overlayXPercent: null,
                            overlayYPercent: null,
                            overlayHeightPercent: null,
                          })
                        }
                        className="tv-focusable px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-slate-200"
                      >
                        Reset Box
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Quality Selector Popover (closed by default; opened from HD icon) */}
        {!isPip && showOsd && showQualityMenu && (
          <div
            role="dialog"
            aria-label="Video Quality Selection"
            className="absolute bottom-24 right-6 z-30 w-72 rounded-xl bg-[#11151E]/95 border border-white/15 backdrop-blur-md p-3 shadow-2xl"
            style={
              fullscreenDockedReserveRight
                ? { right: `calc(${fullscreenDockedReserveRight} + 24px)` }
                : undefined
            }
          >
            <div className="flex items-center justify-between px-2 py-1.5 mb-1">
              <span className="text-xs font-semibold text-slate-300">Video Resolution</span>
              <button
                type="button"
                onClick={() => setShowQualityMenu(false)}
                aria-label="Close quality selector"
                className="tv-focusable p-1 rounded text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-1">
              {QUALITY_OPTIONS.map((opt) => {
                const isSelected = quality === opt.value;
                const displayLabel =
                  opt.value === 'auto' && isSelected && detectedRes
                    ? `Auto (${detectedRes})`
                    : opt.label;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`quality-option-${opt.value}`}
                    data-tv-autofocus={isSelected ? 'true' : undefined}
                    onClick={() => {
                      onChangeQuality(opt.value);
                      setShowQualityMenu(false);
                    }}
                    className={`tv-focusable w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left ${
                      isSelected
                        ? 'bg-[#7C5CFF] text-white'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex flex-col items-start min-w-0">
                      <span className="text-sm font-medium truncate">{displayLabel}</span>
                      <span
                        className={`text-[11px] font-mono ${
                          isSelected ? 'text-white/85' : 'text-slate-400'
                        }`}
                      >
                        {opt.spec}
                      </span>
                    </div>
                    {isSelected && opt.value !== 'auto' && (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-white/90" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 pt-2.5 border-t border-white/10 space-y-2 px-1">
              {!activeVod && (
                <label className="flex items-center justify-between gap-3 cursor-pointer py-1">
                  <div className="min-w-0">
                    <span className="block text-xs font-medium text-slate-100">Low Latency</span>
                    <span className="block text-[10px] text-slate-400">
                      Minimize live stream delay
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="hd-low-latency-toggle"
                    checked={lowLatencyMode}
                    onChange={(e) => onChangeLowLatencyMode?.(e.target.checked)}
                    className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded shrink-0"
                  />
                </label>
              )}

              <label className="flex items-center justify-between gap-3 cursor-pointer py-1">
                <div className="min-w-0">
                  <span className="block text-xs font-medium text-slate-100">Video Stats</span>
                  <span className="block text-[10px] text-slate-400">
                    Show live resolution, latency &amp; frames
                  </span>
                </div>
                <input
                  type="checkbox"
                  data-testid="hd-video-stats-toggle"
                  checked={showVideoStats}
                  onChange={(e) => onChangeShowVideoStats?.(e.target.checked)}
                  className="tv-focusable w-4 h-4 accent-[#7C5CFF] rounded shrink-0"
                />
              </label>
            </div>
          </div>
        )}

        {/* Bottom 10-Foot TV Transport Bar (icon-driven, auto-hides after inactivity) */}
        {!isPip && (
          <div
            ref={bottomOsdRef}
            data-testid="player-osd-bottom"
            aria-hidden={!showOsd}
            className={`absolute left-0 right-0 bottom-0 z-20 flex items-center justify-between gap-4 px-6 py-4 bg-gradient-to-t from-black/95 via-black/80 to-transparent transition-opacity duration-300 ${
              showOsd ? 'opacity-100 visible' : 'opacity-0 invisible pointer-events-none'
            }`}
            style={
              !activeVod && fullscreenDockedReserveRight
                ? { right: fullscreenDockedReserveRight }
                : undefined
            }
          >
            {/* Left: Play/Pause + Live Low-Latency Refresh + Volume Icon + Timer */}
            <div className="flex items-center gap-2.5">
              <button
                ref={playBtnRef}
                type="button"
                data-testid="player-play-btn"
                data-tv-autofocus={activeVod ? 'true' : undefined}
                onFocus={() => {
                  lastBottomBarControlRef.current = 'play';
                }}
                onClick={() => setIsPlaying((p) => !p)}
                aria-label={isPlaying ? 'Pause stream' : 'Play stream'}
                className="tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white"
              >
                {isPlaying ? (
                  <Pause className="w-5 h-5" aria-hidden="true" />
                ) : (
                  <Play className="w-5 h-5 fill-current" aria-hidden="true" />
                )}
              </button>

              {!activeVod && (
                <button
                  ref={liveSyncBtnRef}
                  type="button"
                  data-testid="player-live-sync-btn"
                  onFocus={() => {
                    lastBottomBarControlRef.current = 'live';
                  }}
                  onClick={handleSyncToLiveEdge}
                  aria-label="Refresh stream to lowest-latency live edge"
                  title="Refresh to lowest-latency live edge"
                  className={`tv-focusable inline-flex items-center gap-2 h-11 px-3.5 rounded-lg border text-sm font-semibold whitespace-nowrap ${
                    isSyncingLive
                      ? 'bg-rose-600/35 border-rose-400/60 text-white'
                      : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                  }`}
                >
                  {isSyncingLive ? (
                    <RefreshCw className="w-3.5 h-3.5 text-rose-400 animate-spin" aria-hidden="true" />
                  ) : (
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" aria-hidden="true" />
                  )}
                  <span>Live</span>
                </button>
              )}

              <button
                ref={volumeBtnRef}
                type="button"
                data-testid="volume-popover-btn"
                onFocus={() => {
                  lastBottomBarControlRef.current = 'volume';
                }}
                onClick={() => {
                  setShowVolumeSlider((prev) => !prev);
                  setShowVolumeHud(false);
                  setShowChatModeMenu(false);
                  setShowOverlaySettings(false);
                  setShowQualityMenu(false);
                }}
                aria-expanded={showVolumeSlider}
                aria-label={`Volume (${isMuted ? 0 : volume}%)`}
                title="Volume"
                className={`tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-lg border text-white ${
                  showVolumeSlider
                    ? 'bg-[#7C5CFF] border-[#7C5CFF]'
                    : 'bg-white/10 hover:bg-white/20 border-white/15'
                }`}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-5 h-5" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-5 h-5" aria-hidden="true" />
                )}
              </button>

              <span className="hidden sm:inline-block font-mono tabular-nums text-xs text-slate-300 pl-2">
                {`${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(elapsedSeconds % 60).padStart(2, '0')}`}
              </span>
            </div>

            {/* Right: Inline Chat Mode Menu, Overlay Settings Icon, HD Quality Icon */}
            <div className="flex items-center gap-2.5 flex-wrap justify-end">
              {!activeVod && (
                <>
                  <div className="flex items-center gap-1.5">
                    <button
                      ref={chatModeBtnRef}
                      type="button"
                      data-testid="chat-mode-popover-btn"
                      data-tv-autofocus="true"
                      onFocus={() => {
                        lastBottomBarControlRef.current = 'chat-mode';
                      }}
                      onClick={() => {
                        setShowChatModeMenu((prev) => !prev);
                        setShowVolumeSlider(false);
                        setShowOverlaySettings(false);
                        setShowQualityMenu(false);
                      }}
                      aria-expanded={showChatModeMenu}
                      aria-label={`Chat layout (${chatSettings.mode})`}
                      title="Chat Layout"
                      className={`tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-lg border text-white ${
                        showChatModeMenu
                          ? 'bg-[#7C5CFF] border-[#7C5CFF]'
                          : 'bg-white/10 hover:bg-white/20 border-white/15'
                      }`}
                    >
                      <MessageSquare className="w-5 h-5" aria-hidden="true" />
                    </button>

                    {showChatModeMenu && (
                      <div
                        role="group"
                        aria-label="Chat Layout Options"
                        data-testid="chat-mode-inline-menu"
                        data-tv-scope="true"
                        className="flex items-center gap-1 rounded-lg bg-white/10 border border-white/15 p-1"
                      >
                        {CHAT_MODE_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`chat-mode-option-${opt.value}`}
                            data-tv-autofocus={chatSettings.mode === opt.value ? 'true' : undefined}
                            onClick={() => {
                              onUpdateChatSettings({ mode: opt.value });
                              setShowChatModeMenu(false);
                            }}
                            className={`tv-focusable px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                              chatSettings.mode === opt.value
                                ? 'bg-[#7C5CFF] text-white'
                                : 'text-slate-200 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    ref={overlayBtnRef}
                    type="button"
                    data-testid="overlay-settings-btn"
                    onFocus={() => {
                      lastBottomBarControlRef.current = 'overlay';
                    }}
                    onClick={() => {
                      setShowOverlaySettings((prev) => !prev);
                      setShowVolumeSlider(false);
                      setShowChatModeMenu(false);
                      setShowQualityMenu(false);
                    }}
                    aria-expanded={showOverlaySettings}
                    aria-label="Chat overlay settings"
                    title="Overlay Settings"
                    className={`tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-lg border text-white ${
                      showOverlaySettings
                        ? 'bg-[#7C5CFF] border-[#7C5CFF]'
                        : 'bg-white/10 hover:bg-white/20 border-white/15'
                    }`}
                  >
                    <SlidersHorizontal className="w-5 h-5" aria-hidden="true" />
                  </button>
                </>
              )}

              <button
                ref={qualityBtnRef}
                type="button"
                data-testid="quality-menu-btn"
                onFocus={() => {
                  lastBottomBarControlRef.current = 'quality';
                }}
                onClick={() => {
                  setShowQualityMenu((prev) => !prev);
                  setShowVolumeSlider(false);
                  setShowChatModeMenu(false);
                  setShowOverlaySettings(false);
                }}
                aria-expanded={showQualityMenu}
                aria-label={`Video quality (${
                  quality === 'auto'
                    ? detectedRes
                      ? `Auto ${detectedRes}`
                      : 'Auto'
                    : `${quality} locked`
                })`}
                title="Video Quality"
                className={`tv-focusable inline-flex items-center justify-center w-11 h-11 rounded-lg border text-white ${
                  showQualityMenu
                    ? 'bg-[#7C5CFF] border-[#7C5CFF]'
                    : 'bg-white/10 hover:bg-white/20 border-white/15'
                }`}
              >
                <HdBadgeIcon />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Compact Mini-Player Footer Controls in PiP Mode (draggable bar + Play/Mute controls) */}
      {isPip && (
        <div
          data-testid="pip-footer-bar"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            startPipDrag(e);
          }}
          className={`px-3 py-2 flex items-center justify-between gap-2 bg-[#111620] border-t border-white/10 shrink-0 ${
            isDraggingPip ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-white truncate">{channel.displayName}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {isPipMoveMode
                ? `${pipEditSubMode === 'resize' ? 'Hold Arrows to resize' : 'Hold Arrows to move'} · +/- to resize (${Math.round(currentPipScale * 100)}%)`
                : activeVod
                  ? `VOD · ${activeVod.title}`
                  : channel.category}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="pip-play-btn"
              onClick={() => setIsPlaying((p) => !p)}
              aria-label={isPlaying ? 'Pause mini player' : 'Play mini player'}
              title={isPlaying ? 'Pause' : 'Play'}
              className="tv-focusable inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/[0.06] hover:bg-white/15 text-slate-200 hover:text-white"
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              data-testid="pip-mute-btn"
              onClick={() => setIsMuted(!isMuted)}
              aria-label={isMuted ? 'Unmute mini player' : 'Mute mini player'}
              title={isMuted ? 'Unmute' : 'Mute'}
              className="tv-focusable inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/[0.06] hover:bg-white/15 text-slate-200 hover:text-white"
            >
              {isMuted ? (
                <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Docked / Fullscreen Docked Side Chat Panel */}
      {!isPip &&
        (chatSettings.mode === 'docked' || chatSettings.mode === 'fullscreen-docked') && (
          <ChatOverlay
            channelName={channel.login}
            channelDisplayName={channel.displayName}
            messages={messages}
            settings={chatSettings}
            bttvCount={bttvCount}
            quickEmotes={allEmotes}
            globalBttvEmotes={globalBttvEmotes}
            channelBttvEmotes={channelBttvEmotes}
            followedChannels={followedLiveChannels}
            pinnedChannels={pinnedChannels}
            badgeLookup={badgeLookup}
            ircState={ircState}
            ircAuthMode={ircAuthMode}
            signedInUser={signedInUser}
            emoteReloadNonce={emoteReloadNonce}
            osdVisible={showOsd}
            topEvent={topEvent}
            recentEventsById={recentEventsById}
            onDismissTopEvent={dismissTopEvent}
            onOpenNotificationMenu={setNotificationMenuTarget}
            onSendLocalMessage={sendLocalMessage}
            onUpdateSettings={onUpdateChatSettings}
            onRegisterControls={handleRegisterChatControls}
          />
        )}

      {/* Interactive Poll / Prediction / Chat Alert Details Menu */}
      {!isPip && resolvedMenuTarget && (
        <ChatNotificationMenu
          target={resolvedMenuTarget}
          notificationSettings={chatSettings.notifications}
          channelDisplayName={channel.displayName}
          canSendIrc={canSendIrc}
          rightOffsetCss={fullscreenDockedReserveRight}
          onClose={() => setNotificationMenuTarget(null)}
          onDismissTopEvent={dismissTopEvent}
          onRefreshChannelEvents={refreshChannelEvents}
          onReplyInChat={(prefix) => {
            chatOverlayControlsRef.current?.prefillDraft(prefix);
          }}
          onUpdateNotificationSettings={(notifications) =>
            onUpdateChatSettings({ notifications })
          }
          onOpenNotificationSettings={onOpenNotificationSettings}
        />
      )}
    </section>
  );
}
