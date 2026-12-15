import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  AtSign,
  BarChart3,
  Coins,
  CornerDownRight,
  Flame,
  Gem,
  Gift,
  Maximize2,
  Megaphone,
  Move,
  Pin,
  RotateCcw,
  Send,
  Smile,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type {
  BttvEmote,
  ChatMessage,
  ChatOverlaySettings,
  ChatTopEvent,
  StreamChannel,
} from '../types/twitch';
import { DEFAULT_BTTV_EMOTES } from '../data/bttvCatalog';
import {
  buildAllChannelsEmoteGroups,
  buildChannelSubEmotes,
  GLOBAL_TWITCH_EMOTES,
} from '../data/twitchEmoteCatalog';
import { shouldShowMessageInChat } from '../utils/chatNotifications';
import type { SpatialDirection } from '../utils/spatialNav';
import {
  applyOsdClearanceToOverlayBox,
  clampOverlayBox,
  DEFAULT_CHAT_GEOMETRY_FALLBACK,
  getResolvedOverlayBox,
  MAX_OVERLAY_WIDTH_PCT,
  measureOverlayBoxFromElements,
  MIN_OVERLAY_WIDTH_PCT,
  moveOverlayBox,
  resizeOverlayBox,
  stepOverlayBoxByDirection,
  type OverlayBoxPct,
} from '../utils/chatOverlayGeometry';
import {
  evaluateChatScroll,
  USER_SCROLL_INTENT_WINDOW_MS,
} from '../utils/chatScrollPause';
import {
  resolveChatBadge,
  type TwitchBadgeLookup,
} from '../utils/twitchBadges';
import { EmoteToken, TwitchEmoteToken } from './EmoteToken';

export interface ChatOverlayControls {
  selectOverlayContainer: () => boolean;
  isOverlayContainerFocused: () => boolean;
  isInsideChatPanel: () => boolean;
  isInComposerWithoutPicker: () => boolean;
  isScrollPaused: () => boolean;
  isScrollPausedBtnFocused: () => boolean;
  focusScrollPausedBtn: () => boolean;
  isEditingLayout: () => boolean;
  enterLayoutEdit: () => void;
  exitLayoutEdit: (refocusContainer?: boolean) => void;
  toggleLayoutSubMode: () => void;
  nudgeLayout: (direction: SpatialDirection, forceResize?: boolean) => boolean;
  focusChatInput: () => boolean;
  prefillDraft: (text: string) => void;
  focusBannerActionBtn: () => boolean;
  hasTopBanner: () => boolean;
  isEmotePickerOpen: () => boolean;
  closeEmotePicker: (refocusToggle?: boolean) => void;
}

interface ChatOverlayProps {
  channelName: string;
  channelDisplayName: string;
  messages: ChatMessage[];
  settings: ChatOverlaySettings;
  bttvCount: number;
  quickEmotes: BttvEmote[];
  globalBttvEmotes?: BttvEmote[];
  channelBttvEmotes?: BttvEmote[];
  followedChannels?: StreamChannel[];
  pinnedChannels?: StreamChannel[];
  badgeLookup?: TwitchBadgeLookup;
  ircState: 'connecting' | 'connected' | 'error';
  ircAuthMode?: 'authenticated' | 'anonymous';
  signedInUser?: string | null;
  emoteReloadNonce?: number;
  osdVisible?: boolean;
  topEvent?: ChatTopEvent | null;
  recentEventsById?: Record<string, ChatTopEvent>;
  onDismissTopEvent?: (id: string) => void;
  onOpenNotificationMenu?: (payload: {
    event: ChatTopEvent | null;
    message?: ChatMessage | null;
  }) => void;
  onSendLocalMessage: (text: string) => boolean;
  onUpdateSettings?: (patch: Partial<ChatOverlaySettings>) => void;
  onRegisterControls?: (controls: ChatOverlayControls | null) => void;
  onLayoutEditChange?: (editing: boolean) => void;
}

const FONT_SIZE_MAP = {
  large: {
    text: 'text-[17px] leading-[1.45]',
    emote: 'h-7',
    badge: 'w-5 h-5',
  },
  standard: {
    text: 'text-[15px] leading-[1.42]',
    emote: 'h-6',
    badge: 'w-[18px] h-[18px]',
  },
  compact: {
    text: 'text-[13px] leading-[1.35]',
    emote: 'h-5',
    badge: 'w-4 h-4',
  },
} as const;

const BADGE_STYLE: Record<string, { label: string; bg: string }> = {
  broadcaster: { label: 'LIVE', bg: 'bg-rose-600/90 text-white' },
  moderator: { label: 'MOD', bg: 'bg-emerald-600/90 text-white' },
  vip: { label: 'VIP', bg: 'bg-fuchsia-600/90 text-white' },
  subscriber: { label: 'SUB', bg: 'bg-violet-600/90 text-white' },
  founder: { label: 'FND', bg: 'bg-amber-600/90 text-white' },
  staff: { label: 'STF', bg: 'bg-sky-600/90 text-white' },
};

function ChatBadgeToken({
  setId,
  version,
  badgeLookup,
  sizeClass,
}: {
  setId: string;
  version: string;
  badgeLookup?: TwitchBadgeLookup;
  sizeClass: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const resolved = badgeLookup ? resolveChatBadge(setId, version, badgeLookup) : null;
  const resolvedUrl = resolved?.imageUrl ?? null;

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedUrl]);

  if (resolved && !imgFailed) {
    return (
      <img
        src={resolved.imageUrl}
        alt={resolved.title}
        title={resolved.title}
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
        data-testid="chat-badge-img"
        data-badge-set={setId}
        data-badge-version={version}
        className={`inline-block align-middle mr-1 rounded-[2px] select-none object-contain ${sizeClass}`}
      />
    );
  }

  const style = BADGE_STYLE[setId];
  if (!style) return null;
  return (
    <span
      data-testid="chat-badge-fallback"
      data-badge-set={setId}
      className={`inline-block align-middle mr-1 px-1 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider ${style.bg}`}
    >
      {style.label}
    </span>
  );
}

export function ChatOverlay({
  channelName,
  channelDisplayName,
  messages,
  settings,
  quickEmotes,
  globalBttvEmotes,
  channelBttvEmotes,
  followedChannels = [],
  pinnedChannels = [],
  badgeLookup,
  signedInUser = null,
  emoteReloadNonce = 0,
  osdVisible = true,
  topEvent = null,
  recentEventsById = {},
  onDismissTopEvent,
  onOpenNotificationMenu,
  onSendLocalMessage,
  onUpdateSettings,
  onRegisterControls,
  onLayoutEditChange,
}: ChatOverlayProps) {
  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const emojiToggleBtnRef = useRef<HTMLButtonElement>(null);
  const scrollPausedBtnRef = useRef<HTMLButtonElement>(null);
  const bannerActionBtnRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState('');
  const [showEmotePicker, setShowEmotePicker] = useState(false);
  const [activeEmoteTab, setActiveEmoteTab] = useState<
    'twitch' | 'sub' | 'all-channels' | 'bttv'
  >('twitch');
  const [isScrollPaused, setIsScrollPaused] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const [isOverlayFocused, setIsOverlayFocused] = useState(false);
  const [isEditingLayout, setIsEditingLayout] = useState(false);
  const [editSubMode, setEditSubMode] = useState<'move' | 'resize'>('move');
  const [renderedTopEvent, setRenderedTopEvent] = useState<ChatTopEvent | null>(topEvent);

  const hasTopBannerAction = Boolean(
    topEvent && (topEvent.kind === 'poll' || topEvent.kind === 'prediction')
  );
  const hasTopBannerRef = useRef(hasTopBannerAction);
  hasTopBannerRef.current = hasTopBannerAction;

  const currentChannelSubEmotes = useMemo(
    () => buildChannelSubEmotes(channelName, channelDisplayName),
    [channelName, channelDisplayName]
  );

  const allChannelsEmoteGroups = useMemo(
    () =>
      buildAllChannelsEmoteGroups(
        { login: channelName, displayName: channelDisplayName },
        followedChannels,
        pinnedChannels
      ),
    [channelName, channelDisplayName, followedChannels, pinnedChannels]
  );

  const resolvedChannelBttvEmotes = useMemo(() => {
    if (channelBttvEmotes && channelBttvEmotes.length > 0) {
      return channelBttvEmotes;
    }
    const fromQuick = quickEmotes.filter(
      (e) => e.source === 'bttv-channel' && !e.id.startsWith('sub-')
    );
    if (fromQuick.length > 0) return fromQuick;
    return DEFAULT_BTTV_EMOTES.filter((e) => e.source === 'bttv-channel').map((e) => ({
      ...e,
      channelName: channelDisplayName,
    }));
  }, [channelBttvEmotes, quickEmotes, channelDisplayName]);

  const resolvedGlobalBttvEmotes = useMemo(() => {
    if (globalBttvEmotes && globalBttvEmotes.length > 0) {
      return globalBttvEmotes;
    }
    const fromQuick = quickEmotes.filter(
      (e) => e.source === 'bttv-global' && !e.id.startsWith('twitch-global-')
    );
    if (fromQuick.length > 0) return fromQuick;
    return DEFAULT_BTTV_EMOTES.filter((e) => e.source === 'bttv-global');
  }, [globalBttvEmotes, quickEmotes]);

  const visibleMessages = useMemo(
    () => messages.filter((msg) => shouldShowMessageInChat(msg, settings.notifications)),
    [messages, settings.notifications]
  );

  const isScrollPausedRef = useRef(false);
  const lastMsgIdRef = useRef<string | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticRafRef = useRef<number | null>(null);
  const userScrollIntentUntilRef = useRef(0);
  const isDraggingScrollbarRef = useRef(false);

  const scale = FONT_SIZE_MAP[settings.fontSize];
  const isOverlay = settings.mode === 'overlay';
  const alpha = Math.max(0.2, Math.min(0.95, settings.opacity / 100));
  const resolvedBox = isOverlay ? getResolvedOverlayBox(settings) : null;
  const effectiveBox = resolvedBox
    ? applyOsdClearanceToOverlayBox(
        resolvedBox,
        osdVisible && !isEditingLayout,
        panelRef.current?.parentElement?.clientHeight ||
          (typeof window !== 'undefined' ? window.innerHeight : 1080),
        96
      )
    : null;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const isEditingRef = useRef(isEditingLayout);
  isEditingRef.current = isEditingLayout;
  const editSubModeRef = useRef(editSubMode);
  editSubModeRef.current = editSubMode;
  const showEmotePickerRef = useRef(showEmotePicker);
  showEmotePickerRef.current = showEmotePicker;
  const onUpdateSettingsRef = useRef(onUpdateSettings);
  onUpdateSettingsRef.current = onUpdateSettings;

  useEffect(() => {
    if (!isOverlay && isEditingLayout) {
      setIsEditingLayout(false);
    }
  }, [isOverlay, isEditingLayout]);

  useEffect(() => {
    onLayoutEditChange?.(isOverlay && isEditingLayout);
  }, [isOverlay, isEditingLayout, onLayoutEditChange]);

  // Preserve the last event briefly during the 360ms slide-up collapse animation
  useEffect(() => {
    if (topEvent) {
      setRenderedTopEvent(topEvent);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setRenderedTopEvent(null);
    }, 360);
    return () => window.clearTimeout(timer);
  }, [topEvent]);

  const getCurrentBox = useCallback((): OverlayBoxPct => {
    const cur = settingsRef.current;
    const existing = getResolvedOverlayBox(cur);
    if (existing) return existing;
    return measureOverlayBoxFromElements(
      panelRef.current,
      panelRef.current?.parentElement ?? null,
      cur.widthPercent
    );
  }, []);

  const applyOverlayBox = useCallback((nextBox: OverlayBoxPct) => {
    const clamped = clampOverlayBox(nextBox);
    onUpdateSettingsRef.current?.({
      widthPercent: clamped.widthPercent,
      overlayXPercent: clamped.xPercent,
      overlayYPercent: clamped.yPercent,
      overlayHeightPercent: clamped.heightPercent,
    });
  }, []);

  const resetOverlayBox = useCallback(() => {
    onUpdateSettingsRef.current?.({
      widthPercent: DEFAULT_CHAT_GEOMETRY_FALLBACK.widthPercent,
      overlayXPercent: null,
      overlayYPercent: null,
      overlayHeightPercent: null,
    });
  }, []);

  const nudgeLayout = useCallback(
    (direction: SpatialDirection, forceResize = false): boolean => {
      if (!isEditingRef.current || settingsRef.current.mode !== 'overlay') return false;
      const mode = forceResize ? 'resize' : editSubModeRef.current;
      const current = getCurrentBox();
      const updated = stepOverlayBoxByDirection(current, direction, mode);
      applyOverlayBox(updated);
      return true;
    },
    [applyOverlayBox, getCurrentBox]
  );

  const selectOverlayContainer = useCallback((): boolean => {
    if (settingsRef.current.mode !== 'overlay' || !panelRef.current) return false;
    try {
      document.documentElement.dataset.inputMode = 'remote';
    } catch {
      // ignore
    }
    panelRef.current.focus({ preventScroll: true });
    setIsOverlayFocused(true);
    return true;
  }, []);

  const enterLayoutEdit = useCallback(() => {
    if (settingsRef.current.mode !== 'overlay') return;
    // Snapshot initial bounds immediately so first move/resize starts cleanly without a jump
    if (!getResolvedOverlayBox(settingsRef.current)) {
      applyOverlayBox(getCurrentBox());
    }
    setShowEmotePicker(false);
    setEditSubMode('move');
    isEditingRef.current = true;
    setIsEditingLayout(true);
    setIsOverlayFocused(true);
    try {
      document.documentElement.dataset.inputMode = 'remote';
    } catch {
      // ignore
    }
    // Focus synchronously so dialog/popover unmount reconciliation keeps focus on the chat box
    panelRef.current?.focus({ preventScroll: true });
    window.setTimeout(() => {
      if (isEditingRef.current && panelRef.current && document.activeElement !== panelRef.current) {
        panelRef.current.focus({ preventScroll: true });
      }
    }, 25);
  }, [applyOverlayBox, getCurrentBox]);

  const exitLayoutEdit = useCallback((refocusContainer = true) => {
    isEditingRef.current = false;
    setIsEditingLayout(false);
    if (refocusContainer) {
      panelRef.current?.focus({ preventScroll: true });
      window.setTimeout(() => {
        panelRef.current?.focus({ preventScroll: true });
      }, 10);
    }
  }, []);

  const toggleLayoutSubMode = useCallback(() => {
    setEditSubMode((prev) => (prev === 'move' ? 'resize' : 'move'));
  }, []);

  const focusChatInput = useCallback((): boolean => {
    if (!inputRef.current) return false;
    inputRef.current.focus({ preventScroll: true });
    setIsOverlayFocused(false);
    return true;
  }, []);

  const prefillDraft = useCallback((text: string) => {
    setDraft(text);
    setShowEmotePicker(false);
    setIsOverlayFocused(false);
    window.setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus({ preventScroll: true });
        const len = inputRef.current.value.length;
        try {
          inputRef.current.setSelectionRange(len, len);
        } catch {
          // ignore
        }
      }
    }, 20);
  }, []);

  const focusBannerActionBtn = useCallback((): boolean => {
    if (!bannerActionBtnRef.current) return false;
    bannerActionBtnRef.current.focus({ preventScroll: true });
    setIsOverlayFocused(false);
    return true;
  }, []);

  const focusScrollPausedBtn = useCallback((): boolean => {
    if (!isScrollPausedRef.current || !scrollPausedBtnRef.current) return false;
    scrollPausedBtnRef.current.focus({ preventScroll: true });
    setIsOverlayFocused(false);
    return true;
  }, []);

  const closeEmotePicker = useCallback((refocusToggle = true) => {
    setShowEmotePicker(false);
    if (refocusToggle) {
      window.setTimeout(() => {
        emojiToggleBtnRef.current?.focus({ preventScroll: true });
      }, 10);
    }
  }, []);

  // Register imperative overlay selection & move/resize controls for PlayerView / App.tsx
  useEffect(() => {
    if (!onRegisterControls) return;
    onRegisterControls({
      selectOverlayContainer,
      isOverlayContainerFocused: () =>
        settingsRef.current.mode === 'overlay' && document.activeElement === panelRef.current,
      isInsideChatPanel: () => {
        const active = document.activeElement as HTMLElement | null;
        return Boolean(active && panelRef.current?.contains(active));
      },
      isInComposerWithoutPicker: () => {
        if (showEmotePickerRef.current) return false;
        const active = document.activeElement as HTMLElement | null;
        return Boolean(
          active &&
            panelRef.current?.contains(active) &&
            active.closest('[data-testid="chat-composer-bar"]')
        );
      },
      isScrollPaused: () => isScrollPausedRef.current,
      isScrollPausedBtnFocused: () =>
        Boolean(scrollPausedBtnRef.current && document.activeElement === scrollPausedBtnRef.current),
      focusScrollPausedBtn,
      isEditingLayout: () => settingsRef.current.mode === 'overlay' && isEditingRef.current,
      enterLayoutEdit,
      exitLayoutEdit,
      toggleLayoutSubMode,
      nudgeLayout,
      focusChatInput,
      prefillDraft,
      focusBannerActionBtn,
      hasTopBanner: () => hasTopBannerRef.current,
      isEmotePickerOpen: () => showEmotePickerRef.current,
      closeEmotePicker,
    });
    return () => onRegisterControls(null);
  }, [
    onRegisterControls,
    selectOverlayContainer,
    focusScrollPausedBtn,
    enterLayoutEdit,
    exitLayoutEdit,
    toggleLayoutSubMode,
    nudgeLayout,
    focusChatInput,
    prefillDraft,
    focusBannerActionBtn,
    closeEmotePicker,
  ]);

  const markUserScrollIntent = useCallback(() => {
    userScrollIntentUntilRef.current = Date.now() + USER_SCROLL_INTENT_WINDOW_MS;
  }, []);

  const hasActiveUserScrollIntent = useCallback(() => {
    if (isDraggingScrollbarRef.current) return true;
    const now = Date.now();
    if (now <= userScrollIntentUntilRef.current) return true;
    const domUntil = Number(scrollRef.current?.dataset.userScrollIntentUntil || 0);
    return Number.isFinite(domUntil) && now <= domUntil;
  }, []);

  const pinToBottomNow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    isProgrammaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    if (programmaticRafRef.current !== null) {
      window.cancelAnimationFrame(programmaticRafRef.current);
    }
    programmaticRafRef.current = window.requestAnimationFrame(() => {
      if (scrollRef.current && !isScrollPausedRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
      isProgrammaticScrollRef.current = false;
      programmaticRafRef.current = null;
    });
  }, []);

  const scrollToBottom = useCallback(() => {
    const wasPausedBtnFocused =
      scrollPausedBtnRef.current !== null &&
      document.activeElement === scrollPausedBtnRef.current;

    userScrollIntentUntilRef.current = 0;
    isDraggingScrollbarRef.current = false;
    if (scrollRef.current) {
      delete scrollRef.current.dataset.userScrollIntentUntil;
    }

    isScrollPausedRef.current = false;
    setIsScrollPaused(false);
    setUnreadCount(0);
    pinToBottomNow();

    if (wasPausedBtnFocused) {
      window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 0);
    }
  }, [pinToBottomNow]);

  useEffect(() => {
    return () => {
      isDraggingScrollbarRef.current = false;
      if (programmaticRafRef.current !== null) {
        window.cancelAnimationFrame(programmaticRafRef.current);
      }
    };
  }, []);

  // Reset scroll pause when switching channels
  useEffect(() => {
    lastMsgIdRef.current = null;
    scrollToBottom();
  }, [channelName, scrollToBottom]);

  // Keep pinned to bottom when container resizes (e.g. OSD auto-hide or layout resize) or emote images load
  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      if (!isScrollPausedRef.current && !hasActiveUserScrollIntent()) {
        pinToBottomNow();
      }
    });
    observer.observe(scroller);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [hasActiveUserScrollIntent, pinToBottomNow]);

  // Auto-scroll on incoming messages unless user intentionally scrolled up
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const latestId =
      visibleMessages.length > 0 ? visibleMessages[visibleMessages.length - 1].id : null;

    if (!el) return;

    if (!isScrollPausedRef.current) {
      if (!hasActiveUserScrollIntent()) {
        pinToBottomNow();
      }
      lastMsgIdRef.current = latestId;
      return;
    }

    if (latestId && latestId !== lastMsgIdRef.current) {
      const prevIdx = lastMsgIdRef.current
        ? visibleMessages.findIndex((m) => m.id === lastMsgIdRef.current)
        : -1;
      const added = prevIdx >= 0 ? visibleMessages.length - 1 - prevIdx : 1;
      if (added > 0) {
        setUnreadCount((count) => count + added);
      }
      lastMsgIdRef.current = latestId;
    }
  }, [visibleMessages, hasActiveUserScrollIntent, pinToBottomNow]);

  const handleChatScroll = () => {
    const el = scrollRef.current;
    if (!el) return;

    const hasUserIntent = hasActiveUserScrollIntent();

    if (isProgrammaticScrollRef.current && !hasUserIntent) {
      return;
    }

    if (hasUserIntent && programmaticRafRef.current !== null) {
      window.cancelAnimationFrame(programmaticRafRef.current);
      programmaticRafRef.current = null;
      isProgrammaticScrollRef.current = false;
    }

    const decision = evaluateChatScroll({
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      isCurrentlyPaused: isScrollPausedRef.current,
      hasUserScrollIntent: hasUserIntent,
    });

    if (decision.nextPaused !== isScrollPausedRef.current) {
      isScrollPausedRef.current = decision.nextPaused;
      setIsScrollPaused(decision.nextPaused);
    }

    if (decision.resetUnread) {
      setUnreadCount(0);
    }

    if (decision.shouldPinToBottom) {
      pinToBottomNow();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if (onSendLocalMessage(draft)) {
      setDraft('');
      setShowEmotePicker(false);
      scrollToBottom();
    }
  };

  const insertEmote = (code: string) => {
    setDraft((prev) => (prev.trim() ? `${prev.trim()} ${code} ` : `${code} `));
  };

  // Pointer drag support when editing overlay position or dragging resize corner handles
  const startPointerGesture = (
    e: React.PointerEvent<HTMLElement>,
    kind: 'move' | 'se' | 'sw' | 'ne' | 'nw'
  ) => {
    if (!isOverlay) return;
    e.preventDefault();
    e.stopPropagation();

    const container = panelRef.current?.parentElement;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const startBox = getCurrentBox();

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dxPct = ((moveEvent.clientX - startX) / cRect.width) * 100;
      const dyPct = ((moveEvent.clientY - startY) / cRect.height) * 100;

      if (kind === 'move') {
        applyOverlayBox(moveOverlayBox(startBox, dxPct, dyPct));
        return;
      }

      if (kind === 'se') {
        applyOverlayBox(resizeOverlayBox(startBox, dxPct, dyPct));
        return;
      }

      if (kind === 'sw') {
        const nextWidth = Math.max(
          MIN_OVERLAY_WIDTH_PCT,
          Math.min(MAX_OVERLAY_WIDTH_PCT, startBox.widthPercent - dxPct)
        );
        const widthDiff = nextWidth - startBox.widthPercent;
        applyOverlayBox(
          clampOverlayBox({
            xPercent: startBox.xPercent - widthDiff,
            yPercent: startBox.yPercent,
            widthPercent: nextWidth,
            heightPercent: startBox.heightPercent + dyPct,
          })
        );
        return;
      }

      if (kind === 'ne') {
        const nextHeight = Math.max(25, Math.min(96, startBox.heightPercent - dyPct));
        const heightDiff = nextHeight - startBox.heightPercent;
        applyOverlayBox(
          clampOverlayBox({
            xPercent: startBox.xPercent,
            yPercent: startBox.yPercent - heightDiff,
            widthPercent: startBox.widthPercent + dxPct,
            heightPercent: nextHeight,
          })
        );
        return;
      }

      // nw
      const nextWidth = Math.max(
        MIN_OVERLAY_WIDTH_PCT,
        Math.min(MAX_OVERLAY_WIDTH_PCT, startBox.widthPercent - dxPct)
      );
      const nextHeight = Math.max(25, Math.min(96, startBox.heightPercent - dyPct));
      applyOverlayBox(
        clampOverlayBox({
          xPercent: startBox.xPercent - (nextWidth - startBox.widthPercent),
          yPercent: startBox.yPercent - (nextHeight - startBox.heightPercent),
          widthPercent: nextWidth,
          heightPercent: nextHeight,
        })
      );
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  const handlePanelKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (
      showEmotePicker &&
      (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack')
    ) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation?.();
      e.nativeEvent.stopImmediatePropagation?.();
      closeEmotePicker(true);
      return;
    }

    if (!isOverlay) return;

    if (isEditingLayout) {
      if (
        e.shiftKey &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        e.stopPropagation();
        nudgeLayout(e.key, true);
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        applyOverlayBox(resizeOverlayBox(getCurrentBox(), 2.5, 2.5));
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        applyOverlayBox(resizeOverlayBox(getCurrentBox(), -2.5, -2.5));
        return;
      }
      if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        e.stopPropagation();
        resetOverlayBox();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        toggleLayoutSubMode();
      }
    }
  };

  const displayBox = isEditingLayout ? getCurrentBox() : effectiveBox;
  const activeBannerKind: string =
    isOverlay && isEditingLayout
      ? 'layout-edit'
      : isOverlay && isOverlayFocused
        ? 'layout-selected'
        : topEvent
          ? topEvent.kind
          : 'closed';
  const isTopBannerOpen = activeBannerKind !== 'closed';

  const overlayPositionStyle = isOverlay
    ? effectiveBox
      ? {
          left: `${effectiveBox.xPercent}%`,
          top: `${effectiveBox.yPercent}%`,
          width: `${effectiveBox.widthPercent}%`,
          height: `${effectiveBox.heightPercent}%`,
          minWidth: '172px',
          backgroundColor: `rgba(11, 14, 20, ${alpha})`,
        }
      : {
          width: `${settings.widthPercent}%`,
          minWidth: '172px',
          maxWidth: '460px',
          backgroundColor: `rgba(11, 14, 20, ${alpha})`,
        }
    : {
        width: `${settings.widthPercent}%`,
        minWidth: '172px',
        maxWidth: '460px',
        backgroundColor: '#11151E',
      };

  const overlayBorderClass = isEditingLayout
    ? 'border-[#7C5CFF] ring-2 ring-[#7C5CFF] shadow-[0_0_0_5px_rgba(124,92,255,0.38)]'
    : isOverlayFocused
      ? 'border-[#7C5CFF] ring-2 ring-[#7C5CFF] shadow-[0_0_0_4px_rgba(124,92,255,0.30)]'
      : 'border-white/10';

  const eventBannerAccent = (kind: ChatTopEvent['kind']) => {
    switch (kind) {
      case 'mention':
        return {
          cardBorder: 'border-red-500/45',
          rail: 'bg-gradient-to-b from-red-400 to-rose-600',
          glow: 'bg-red-500',
          medallion: 'bg-red-500/18 border-red-400/40 text-red-300',
          labelColor: 'text-red-300',
          bar: 'bg-gradient-to-r from-red-500 to-rose-400',
          Icon: AtSign,
        };
      case 'poll':
        return {
          cardBorder: 'border-sky-400/40',
          rail: 'bg-gradient-to-b from-sky-300 to-blue-500',
          glow: 'bg-sky-500',
          medallion: 'bg-sky-500/18 border-sky-400/35 text-sky-300',
          labelColor: 'text-sky-300',
          bar: 'bg-gradient-to-r from-sky-400 to-blue-400',
          Icon: BarChart3,
        };
      case 'prediction':
        return {
          cardBorder: 'border-amber-400/45',
          rail: 'bg-gradient-to-b from-amber-300 to-rose-500',
          glow: 'bg-amber-500',
          medallion: 'bg-amber-500/18 border-amber-400/40 text-amber-300',
          labelColor: 'text-amber-300',
          bar: 'bg-gradient-to-r from-amber-400 to-pink-400',
          Icon: Coins,
        };
      case 'hype-train':
        return {
          cardBorder: 'border-amber-400/45',
          rail: 'bg-gradient-to-b from-amber-300 to-orange-500',
          glow: 'bg-amber-500',
          medallion: 'bg-amber-500/18 border-amber-400/40 text-amber-300',
          labelColor: 'text-amber-300',
          bar: 'bg-gradient-to-r from-amber-400 to-orange-400',
          Icon: Flame,
        };
      case 'cheer':
        return {
          cardBorder: 'border-amber-400/45',
          rail: 'bg-gradient-to-b from-amber-300 to-yellow-500',
          glow: 'bg-amber-400',
          medallion: 'bg-amber-500/18 border-amber-400/40 text-amber-300',
          labelColor: 'text-amber-300',
          bar: 'bg-gradient-to-r from-amber-400 to-yellow-300',
          Icon: Gem,
        };
      case 'sub':
        return {
          cardBorder: 'border-violet-400/45',
          rail: 'bg-gradient-to-b from-violet-400 to-[#7C5CFF]',
          glow: 'bg-violet-500',
          medallion: 'bg-violet-500/18 border-violet-400/40 text-violet-300',
          labelColor: 'text-violet-300',
          bar: 'bg-gradient-to-r from-violet-400 to-[#7C5CFF]',
          Icon: Star,
        };
      case 'gift-sub':
        return {
          cardBorder: 'border-fuchsia-400/45',
          rail: 'bg-gradient-to-b from-fuchsia-400 to-pink-500',
          glow: 'bg-fuchsia-500',
          medallion: 'bg-fuchsia-500/18 border-fuchsia-400/40 text-fuchsia-300',
          labelColor: 'text-fuchsia-300',
          bar: 'bg-gradient-to-r from-fuchsia-400 to-pink-400',
          Icon: Gift,
        };
      case 'announcement':
        return {
          cardBorder: 'border-[#7C5CFF]/45',
          rail: 'bg-gradient-to-b from-[#A78BFA] to-[#7C5CFF]',
          glow: 'bg-[#7C5CFF]',
          medallion: 'bg-[#7C5CFF]/18 border-[#7C5CFF]/40 text-[#C4B5FD]',
          labelColor: 'text-[#C4B5FD]',
          bar: 'bg-gradient-to-r from-[#7C5CFF] to-[#A78BFA]',
          Icon: Megaphone,
        };
      case 'pinned':
        return {
          cardBorder: 'border-[#7C5CFF]/45',
          rail: 'bg-gradient-to-b from-[#A78BFA] to-[#7C5CFF]',
          glow: 'bg-[#7C5CFF]',
          medallion: 'bg-[#7C5CFF]/18 border-[#7C5CFF]/40 text-[#C4B5FD]',
          labelColor: 'text-[#C4B5FD]',
          bar: 'bg-gradient-to-r from-[#7C5CFF] to-[#A78BFA]',
          Icon: Pin,
        };
      default:
        return {
          cardBorder: 'border-emerald-400/40',
          rail: 'bg-gradient-to-b from-emerald-300 to-teal-500',
          glow: 'bg-emerald-500',
          medallion: 'bg-emerald-500/18 border-emerald-400/40 text-emerald-300',
          labelColor: 'text-emerald-300',
          bar: 'bg-gradient-to-r from-emerald-400 to-teal-400',
          Icon: Sparkles,
        };
    }
  };

  const renderMessageText = (value: string, hasBits?: boolean) => {
    if (!hasBits) return value;
    // Highlight inline Twitch Cheer tokens (e.g. Cheer100, PogChamp500, Kappa50) in gold
    const parts = value.split(/(\b[A-Za-z]{2,20}[1-9][0-9]{0,6}\b)/g);
    return parts.map((part, idx) =>
      idx % 2 === 1 ? (
        <span key={idx} className="font-mono font-bold text-amber-300">
          {part}
        </span>
      ) : (
        <span key={idx}>{part}</span>
      )
    );
  };

  const isSelfChatMessage = (msg: ChatMessage): boolean => {
    if (msg.source === 'system') return false;
    if (msg.isSelf || msg.source === 'local') return true;
    const cleanViewer = (signedInUser || '').trim().replace(/^@+/, '').toLowerCase();
    if (!cleanViewer) return false;
    const msgLogin = (msg.login || msg.username || '').trim().replace(/^@+/, '').toLowerCase();
    return msgLogin === cleanViewer;
  };

  const getMessageCardClass = (msg: ChatMessage, isSelf: boolean): string => {
    if (msg.isMention) {
      return 'bg-red-500/24 border-l-[3px] border-red-500 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
    }
    switch (msg.kind) {
      case 'highlighted':
        return 'bg-[#7C5CFF]/24 border-l-[3px] border-[#A78BFA] rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'gigantified':
        return 'bg-fuchsia-500/16 border-l-[3px] border-fuchsia-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'animated':
        return 'bg-sky-500/16 border-l-[3px] border-sky-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'cheer':
        return 'bg-amber-500/18 border-l-[3px] border-amber-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'gift-sub':
        return 'bg-fuchsia-500/18 border-l-[3px] border-fuchsia-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'sub':
        return 'bg-violet-500/20 border-l-[3px] border-violet-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'raid':
        return 'bg-emerald-500/18 border-l-[3px] border-emerald-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'hype-train':
        return 'bg-amber-500/20 border-l-[3px] border-amber-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'poll':
        return 'bg-sky-500/14 border border-sky-400/35 rounded-lg px-3 py-2.5 -mx-1';
      case 'prediction':
        return 'bg-amber-500/14 border border-amber-400/35 rounded-lg px-3 py-2.5 -mx-1';
      case 'pinned-paid':
        return 'bg-[#7C5CFF]/22 border-l-[3px] border-amber-300 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      case 'announcement': {
        const c = (msg.announcementColor || '').toUpperCase();
        if (c === 'BLUE') {
          return 'bg-sky-500/18 border-l-[3px] border-sky-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
        }
        if (c === 'GREEN') {
          return 'bg-emerald-500/18 border-l-[3px] border-emerald-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
        }
        if (c === 'ORANGE') {
          return 'bg-orange-500/18 border-l-[3px] border-orange-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
        }
        return 'bg-[#7C5CFF]/22 border-l-[3px] border-[#9D84FF] rounded-r-lg px-2.5 py-1.5 -mx-1.5';
      }
      default:
        if (msg.bits && msg.bits > 0) {
          return 'bg-amber-500/18 border-l-[3px] border-amber-400 rounded-r-lg px-2.5 py-1.5 -mx-1.5';
        }
        if (isSelf) {
          return 'bg-[#7C5CFF]/22 border-l-[3px] border-[#7C5CFF] rounded-r-lg px-2.5 py-1.5 -mx-1.5 shadow-[inset_0_0_0_1px_rgba(124,92,255,0.28)]';
        }
        return '';
    }
  };

  return (
    <aside
      ref={panelRef}
      tabIndex={isOverlay ? 0 : undefined}
      aria-label={`Chat overlay for ${channelName}`}
      data-testid="chat-overlay-panel"
      data-scroll-paused={isScrollPaused ? 'true' : 'false'}
      data-overlay-selected={isOverlay && isOverlayFocused ? 'true' : 'false'}
      data-layout-editing={isOverlay && isEditingLayout ? editSubMode : 'off'}
      onFocus={(e) => {
        if (e.target === e.currentTarget && isOverlay) {
          setIsOverlayFocused(true);
        }
      }}
      onBlur={(e) => {
        if (e.target === e.currentTarget) {
          setIsOverlayFocused(false);
        }
      }}
      onClick={(e) => {
        if (!isOverlay || isEditingLayout) return;
        const target = e.target as HTMLElement | null;
        if (
          target?.closest(
            'button, input, textarea, select, a, form, [data-testid="chat-composer-bar"], [data-testid="chat-overlay-selected-banner"]'
          )
        ) {
          return;
        }
        const selectedText = window.getSelection?.()?.toString().trim();
        if (selectedText) return;
        panelRef.current?.focus({ preventScroll: true });
        setIsOverlayFocused(true);
      }}
      onKeyDown={handlePanelKeyDown}
      className={
        isOverlay
          ? `absolute ${
              effectiveBox
                ? 'rounded-xl transition-[height] duration-200'
                : `top-0 right-0 ${
                    osdVisible ? 'bottom-24 rounded-tl-xl' : 'bottom-0'
                  } rounded-l-xl border-r-0 transition-[bottom] duration-200`
            } z-20 flex flex-col border ${overlayBorderClass} backdrop-blur-md overflow-visible focus:outline-none`
          : settings.mode === 'fullscreen-docked'
            ? 'absolute top-0 right-0 bottom-0 z-20 h-full flex flex-col border-l border-white/10 bg-[#11151E] overflow-visible'
            : 'h-full flex flex-col border-l border-white/10 bg-[#11151E] overflow-visible shrink-0'
      }
      style={overlayPositionStyle}
    >
      {/* Collapsible Sliding-Down Top Event & Overlay Control Banner (0px when idle so chat fills 100%) */}
      <div
        data-testid="chat-top-banner-shell"
        data-banner-open={isTopBannerOpen ? 'true' : 'false'}
        data-banner-kind={activeBannerKind}
        aria-hidden={!isTopBannerOpen}
        className={`shrink-0 w-full grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows,opacity] duration-350 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isTopBannerOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
        }`}
      >
        <div className={`${isTopBannerOpen ? 'overflow-visible' : 'overflow-hidden'} min-h-0 min-w-0 w-full`}>
          <div
            className={`min-w-0 w-full transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              isTopBannerOpen ? 'translate-y-0 scale-100 opacity-100' : '-translate-y-3 scale-[0.96] opacity-0'
            }`}
          >
            {isOverlay && isEditingLayout ? (
              <div className="px-3 py-2 border-b border-white/10 bg-[#0A0D13]/70">
                <div
                  data-testid="chat-layout-editor-bar"
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    startPointerGesture(e, 'move');
                  }}
                  className="relative w-full overflow-hidden rounded-xl border border-[#7C5CFF]/45 bg-gradient-to-br from-[#1B2233]/96 via-[#141926]/96 to-[#0E121C]/98 px-3 py-2.5 pl-4 space-y-2 shadow-[0_10px_28px_rgba(0,0,0,0.48)] cursor-move cc-chat-banner-in"
                >
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-gradient-to-b from-[#A78BFA] to-[#7C5CFF]"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="chat-layout-mode-move"
                        onClick={() => {
                          setEditSubMode('move');
                          panelRef.current?.focus({ preventScroll: true });
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                          editSubMode === 'move'
                            ? 'bg-[#7C5CFF] text-white'
                            : 'bg-white/6 text-slate-200 hover:bg-white/12'
                        }`}
                      >
                        <Move className="w-3 h-3" aria-hidden="true" />
                        Move
                      </button>

                      <button
                        type="button"
                        data-testid="chat-layout-mode-resize"
                        onClick={() => {
                          setEditSubMode('resize');
                          panelRef.current?.focus({ preventScroll: true });
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                          editSubMode === 'resize'
                            ? 'bg-[#7C5CFF] text-white'
                            : 'bg-white/6 text-slate-200 hover:bg-white/12'
                        }`}
                      >
                        <Maximize2 className="w-3 h-3" aria-hidden="true" />
                        Resize
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="chat-layout-reset-btn"
                        onClick={() => {
                          resetOverlayBox();
                          panelRef.current?.focus({ preventScroll: true });
                        }}
                        title="Reset position & size"
                        aria-label="Reset chat overlay position and size"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/6 hover:bg-white/12 text-[11px] font-medium text-slate-200 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        Reset
                      </button>
                      <button
                        type="button"
                        data-testid="chat-layout-done-btn"
                        onClick={() => exitLayoutEdit(true)}
                        className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white transition-colors"
                      >
                        Done
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                    <span className="truncate">
                      {editSubMode === 'move'
                        ? 'Arrows / D-Pad: Move · A / Enter: Resize · B: Done'
                        : 'Arrows / D-Pad: Resize · A / Enter: Move · B: Done'}
                    </span>
                    {displayBox && (
                      <span className="font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
                        {Math.round(displayBox.widthPercent)}%×{Math.round(displayBox.heightPercent)}%
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : isOverlay && isOverlayFocused ? (
              <div className="px-3 py-2 border-b border-white/10 bg-[#0A0D13]/70">
                <div
                  data-testid="chat-overlay-selected-banner"
                  onClick={() => enterLayoutEdit()}
                  className="relative w-full overflow-hidden rounded-xl border border-[#7C5CFF]/45 bg-gradient-to-br from-[#1B2233]/96 via-[#141926]/96 to-[#0E121C]/98 px-3 py-2 pl-4 flex items-center justify-between gap-2.5 shadow-[0_10px_28px_rgba(0,0,0,0.48)] cursor-pointer hover:border-[#A78BFA]/70 cc-chat-banner-in"
                >
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-gradient-to-b from-[#A78BFA] to-[#7C5CFF]"
                  />
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-md bg-[#7C5CFF]/18 border border-[#7C5CFF]/40 text-[#C4B5FD] flex items-center justify-center shrink-0">
                      <Move className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                    <span className="text-xs font-medium text-white truncate">
                      Chat Selected · Press A / Enter to Move &amp; Resize
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0">Down: Chat</span>
                </div>
              </div>
            ) : renderedTopEvent ? (
              (() => {
                const style = eventBannerAccent(renderedTopEvent.kind);
                const EventIcon = style.Icon;
                const totalPollVotes = renderedTopEvent.pollChoices
                  ? renderedTopEvent.pollChoices.reduce(
                      (sum, c) => sum + Math.max(0, c.votes || c.points || 0),
                      0
                    )
                  : 0;
                const showBannerActionBtn =
                  renderedTopEvent.kind === 'poll' || renderedTopEvent.kind === 'prediction';
                const actionButtonTitle =
                  renderedTopEvent.kind === 'poll'
                    ? 'Open Poll Menu'
                    : 'Open Prediction Menu';
                return (
                  <div className="px-3 py-2 border-b border-white/10 bg-[#0A0D13]/65 flex justify-center">
                    <div
                      key={renderedTopEvent.id}
                      data-testid="chat-event-banner"
                      data-event-kind={renderedTopEvent.kind}
                      className={`relative w-full min-w-0 overflow-visible rounded-xl border bg-gradient-to-br from-[#1A2132]/96 via-[#141926]/96 to-[#0E121C]/98 ${
                        showBannerActionBtn ? 'pl-6 pr-3' : 'pl-3.5 pr-3'
                      } py-2 shadow-[0_10px_28px_rgba(0,0,0,0.48)] backdrop-blur-md cc-chat-banner-in ${style.cardBorder}`}
                    >
                      {/* Half-in / half-out left action button ONLY when the notification is a Poll or Prediction */}
                      {showBannerActionBtn && (
                        <div className="absolute -left-[17px] top-1/2 -translate-y-1/2 z-30">
                          <button
                            ref={bannerActionBtnRef}
                            type="button"
                            data-testid="chat-event-action-btn"
                            onClick={() => onOpenNotificationMenu?.({ event: renderedTopEvent })}
                            aria-label={actionButtonTitle}
                            title={actionButtonTitle}
                            className="tv-focusable w-[34px] h-[34px] rounded-full border border-[#7C5CFF]/75 bg-[#161D2E] hover:bg-[#7C5CFF] text-white shadow-[0_6px_18px_rgba(0,0,0,0.65)] flex items-center justify-center transition-colors"
                          >
                            <EventIcon className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      )}

                      {/* Inner clipped decoration layer so card glow/sheen stays rounded while button straddles left edge */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl"
                      >
                        <span
                          className={`absolute left-0 top-2 bottom-2 w-1 rounded-r-full ${style.rail}`}
                        />
                        <span
                          className={`absolute -top-8 -left-6 w-36 h-20 rounded-full blur-2xl opacity-25 ${style.glow}`}
                        />
                        <span className="absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent cc-chat-alert-sheen" />
                      </div>

                      <div className="relative z-10 flex items-center gap-2.5">
                        <div
                          className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${style.medallion}`}
                        >
                          <EventIcon className="w-3.5 h-3.5" aria-hidden="true" />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[10px] font-mono font-bold uppercase tracking-wider truncate ${style.labelColor}`}
                            >
                              {renderedTopEvent.badgeText ||
                                renderedTopEvent.kind.replace('-', ' ')}
                            </span>

                            {onDismissTopEvent && (
                              <button
                                type="button"
                                data-testid="chat-event-dismiss-btn"
                                onClick={() => onDismissTopEvent(renderedTopEvent.id)}
                                aria-label="Dismiss chat banner"
                                className="p-0.5 -mr-0.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>

                          <p className="text-xs font-semibold text-white leading-tight truncate mt-0.5">
                            {renderedTopEvent.title}
                          </p>
                          {renderedTopEvent.subtitle && (
                            <p className="text-[11px] text-slate-300/90 leading-tight truncate mt-0.5">
                              {renderedTopEvent.subtitle}
                            </p>
                          )}
                        </div>
                      </div>

                      {typeof renderedTopEvent.progressPercent === 'number' && (
                        <div className="relative z-10 mt-2.5 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-[width] duration-500 ${style.bar}`}
                            style={{
                              width: `${Math.max(4, Math.min(100, renderedTopEvent.progressPercent))}%`,
                            }}
                          />
                        </div>
                      )}

                      {renderedTopEvent.pollChoices && renderedTopEvent.pollChoices.length > 0 && (
                        <div className="relative z-10 mt-2.5 pt-2 border-t border-white/8 space-y-1.5">
                          {renderedTopEvent.pollChoices.slice(0, 4).map((choice, idx) => {
                            const metric = Math.max(0, choice.votes || choice.points || 0);
                            const pct =
                              totalPollVotes > 0 ? Math.round((metric / totalPollVotes) * 100) : 0;
                            const barClass =
                              renderedTopEvent.kind === 'prediction'
                                ? choice.color === 'PINK' || idx % 2 === 1
                                  ? 'bg-pink-500'
                                  : 'bg-sky-400'
                                : style.bar;
                            return (
                              <div key={choice.id} className="space-y-0.5">
                                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-100">
                                  <span className="truncate">{choice.title}</span>
                                  <span className="font-mono tabular-nums text-[10px] text-slate-300 shrink-0">
                                    {pct}%
                                  </span>
                                </div>
                                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-[width] duration-300 ${barClass}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : null}
          </div>
        </div>
      </div>

      {/* Scrollable Message Stream with Scroll-Pause Protection */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden rounded-t-xl">
        <div
          ref={scrollRef}
          onScroll={handleChatScroll}
          onWheel={(e) => {
            if (e.deltaY < 0) markUserScrollIntent();
          }}
          onTouchMove={(e) => {
            if (e.currentTarget.scrollHeight > e.currentTarget.clientHeight) {
              markUserScrollIntent();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'PageUp' || e.key === 'Home' || e.key === 'ArrowUp') {
              markUserScrollIntent();
            }
          }}
          onPointerDown={(e) => {
            if (isEditingLayout) {
              startPointerGesture(e, 'move');
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            if (
              e.clientX >= rect.right - 28 &&
              e.currentTarget.scrollHeight > e.currentTarget.clientHeight
            ) {
              isDraggingScrollbarRef.current = true;
              markUserScrollIntent();
              const finishDrag = () => {
                isDraggingScrollbarRef.current = false;
                markUserScrollIntent();
                window.removeEventListener('pointerup', finishDrag);
                window.removeEventListener('pointercancel', finishDrag);
              };
              window.addEventListener('pointerup', finishDrag);
              window.addEventListener('pointercancel', finishDrag);
            }
          }}
          data-testid="chat-message-list"
          className={`flex-1 min-h-0 overflow-y-auto overscroll-contain tv-scroll [overflow-anchor:none] px-4 py-3 ${
            isEditingLayout ? 'cursor-move' : ''
          }`}
        >
          <div ref={contentRef} className="space-y-2.5">
            {visibleMessages.map((msg) => {
              const isSelf = isSelfChatMessage(msg);
              const cardClass = getMessageCardClass(msg, isSelf);
              const isNoticeWithoutBody =
                Boolean(msg.systemText) && (!msg.rawText || msg.tokens.length === 0);

              if (msg.kind === 'poll' || msg.kind === 'prediction') {
                const isPred = msg.kind === 'prediction';
                const choices = msg.pollChoices ?? [];
                const totalMetrics = choices.reduce(
                  (sum, c) => sum + Math.max(0, c.votes || c.points || 0),
                  0
                );
                const linkedEvent =
                  (msg.eventId && recentEventsById[msg.eventId]) ||
                  (renderedTopEvent && renderedTopEvent.id === msg.eventId ? renderedTopEvent : null);

                return (
                  <div
                    key={msg.id}
                    data-testid="inchat-event-card"
                    data-chat-kind={msg.kind}
                    className={`break-words text-xs text-[#F1F5F9] space-y-2 ${cardClass}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider ${
                          isPred ? 'text-amber-300' : 'text-sky-300'
                        }`}
                      >
                        {isPred ? (
                          <Coins className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <BarChart3 className="w-3 h-3" aria-hidden="true" />
                        )}
                        {msg.highlightLabel || (isPred ? 'PREDICTION' : 'POLL')}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                        {msg.eventStatus && <span>{msg.eventStatus}</span>}
                        {settings.showTimestamps && <span>{msg.timestamp}</span>}
                      </div>
                    </div>

                    <div className="text-[13px] font-semibold text-white leading-snug">
                      {msg.systemText || msg.rawText}
                    </div>
                    {msg.eventSubtitle && (
                      <div className="text-[11px] text-slate-300/90 leading-snug">
                        {msg.eventSubtitle}
                      </div>
                    )}

                    {choices.length > 0 && (
                      <div className="space-y-1.5 pt-0.5">
                        {choices.slice(0, 4).map((choice, idx) => {
                          const metric = Math.max(0, choice.votes || choice.points || 0);
                          const pct =
                            totalMetrics > 0 ? Math.round((metric / totalMetrics) * 100) : 0;
                          const barClass = isPred
                            ? choice.color === 'PINK' || idx % 2 === 1
                              ? 'bg-pink-500'
                              : 'bg-sky-400'
                            : 'bg-sky-400';
                          return (
                            <div key={choice.id} className="space-y-0.5">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-100">
                                <span className="truncate">{choice.title}</span>
                                <span className="font-mono tabular-nums text-[10px] text-slate-300 shrink-0">
                                  {pct}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${barClass}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {onOpenNotificationMenu && (() => {
                      const EventIcon = isPred ? Coins : BarChart3;
                      return (
                      <button
                        type="button"
                        data-testid="inchat-event-open-btn"
                        onClick={() =>
                          onOpenNotificationMenu({ event: linkedEvent, message: msg })
                        }
                        className="tv-focusable w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.07] hover:bg-[#7C5CFF] text-[11px] font-semibold text-slate-100 transition-colors"
                      >
                        <EventIcon className="w-3.5 h-3.5" aria-hidden="true" />
                        {isPred ? 'Open Prediction Menu' : 'Open Poll Menu'}
                      </button>
                      );
                    })()}
                  </div>
                );
              }

              // For Twitch "Gigantify an Emote" Power-Up, find the last emote token and display it large
              let gigantifiedTokenIdx = -1;
              if (msg.isGigantified && msg.tokens.length > 0) {
                for (let t = msg.tokens.length - 1; t >= 0; t -= 1) {
                  if (msg.tokens[t].type === 'twitch-emote' || msg.tokens[t].type === 'bttv') {
                    gigantifiedTokenIdx = t;
                    break;
                  }
                }
              }
              const gigantifiedToken =
                gigantifiedTokenIdx >= 0 ? msg.tokens[gigantifiedTokenIdx] : null;
              const inlineTokens =
                gigantifiedTokenIdx >= 0
                  ? msg.tokens.filter((_, idx) => idx !== gigantifiedTokenIdx)
                  : msg.tokens;

              const headerBadgeText = msg.isMention
                ? msg.isDirectReply
                  ? 'REPLY TO YOU'
                  : '@MENTION'
                : msg.highlightLabel === 'Highlighted Message'
                  ? 'Highlighted'
                  : msg.highlightLabel;

              return (
                <div
                  key={msg.id}
                  data-chat-kind={msg.kind || 'normal'}
                  data-chat-self={isSelf ? 'true' : undefined}
                  data-chat-mention={msg.isMention ? 'true' : undefined}
                  className={`break-words ${scale.text} text-[#F1F5F9] [text-shadow:0_1px_2px_rgba(0,0,0,0.85)] ${cardClass}`}
                >
                  {/* Reply context quote */}
                  {msg.replyTo && (
                    <div
                      data-testid="chat-reply-quote"
                      title={`@${msg.replyTo.username}: ${msg.replyTo.messageBody}`}
                      className={`flex items-center gap-1 text-[11px] leading-snug mb-0.5 truncate ${
                        msg.isMention ? 'text-red-200' : 'text-slate-400'
                      }`}
                    >
                      <CornerDownRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Re: {msg.replyTo.messageBody || `@${msg.replyTo.username}`}
                      </span>
                    </div>
                  )}

                  {/* Special Event / Power-Up / Bits / Mention Header Chip */}
                  {headerBadgeText && (
                    <div className="flex items-center gap-1.5 mb-0.5 text-[10px] font-mono font-bold uppercase tracking-wider">
                      {msg.isMention ? (
                        <span className="inline-flex items-center gap-1 text-red-200">
                          <AtSign className="w-3 h-3 text-red-400" aria-hidden="true" />
                          {headerBadgeText}
                        </span>
                      ) : msg.kind === 'gift-sub' ? (
                        <span className="inline-flex items-center gap-1 text-fuchsia-200">
                          <Gift className="w-3 h-3 text-fuchsia-300" aria-hidden="true" />
                          {headerBadgeText}
                        </span>
                      ) : msg.kind === 'sub' ? (
                        <span className="inline-flex items-center gap-1 text-violet-200">
                          <Star className="w-3 h-3 text-violet-300" aria-hidden="true" />
                          {headerBadgeText}
                        </span>
                      ) : msg.kind === 'cheer' || (msg.bits && msg.bits > 0 && !msg.isGigantified) ? (
                        <span className="inline-flex items-center gap-1 text-amber-200">
                          <Gem className="w-3 h-3 text-amber-300" aria-hidden="true" />
                          {headerBadgeText}
                        </span>
                      ) : msg.kind === 'announcement' ? (
                        <span className="inline-flex items-center gap-1 text-violet-200">
                          <Megaphone className="w-3 h-3 text-violet-300" aria-hidden="true" />
                          {headerBadgeText}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-violet-200">
                          <Sparkles className="w-3 h-3 text-fuchsia-300" aria-hidden="true" />
                          {headerBadgeText}
                        </span>
                      )}
                    </div>
                  )}

                  {/* System Notice Line (Subs, Gift Subs, Raids, Bits Badge Milestones, Hype Train) */}
                  {msg.systemText && (
                    <div
                      className={`text-[13px] font-semibold leading-snug ${
                        isNoticeWithoutBody ? '' : 'mb-1'
                      } ${
                        msg.kind === 'gift-sub'
                          ? 'text-fuchsia-100'
                          : msg.kind === 'cheer'
                            ? 'text-amber-100'
                            : msg.kind === 'raid'
                              ? 'text-emerald-100'
                              : 'text-violet-100'
                      }`}
                    >
                      {msg.systemText}
                    </div>
                  )}

                  {/* Author + Tokenized Message Body */}
                  {!isNoticeWithoutBody && (
                    <div>
                      {settings.showTimestamps && (
                        <span className="font-mono text-[11px] text-slate-400 mr-1.5 tabular-nums">
                          {msg.timestamp}
                        </span>
                      )}

                      {(msg.badgeVersions && msg.badgeVersions.length > 0
                        ? msg.badgeVersions
                        : msg.badges.map((badge) => ({
                            setId: badge,
                            version: badge === 'subscriber' || badge === 'founder' ? '0' : '1',
                          }))
                      ).map((entry, badgeIdx) => (
                        <ChatBadgeToken
                          key={`${entry.setId}-${entry.version}-${badgeIdx}`}
                          setId={entry.setId}
                          version={entry.version}
                          badgeLookup={badgeLookup}
                          sizeClass={scale.badge}
                        />
                      ))}

                      {isSelf && (
                        <span
                          data-testid="chat-self-badge"
                          className="inline-block align-middle mr-1 px-1.5 py-0.5 rounded bg-[#7C5CFF] text-white text-[10px] font-mono font-bold tracking-wider uppercase"
                        >
                          YOU
                        </span>
                      )}

                      <span className="font-semibold mr-1.5" style={{ color: msg.color }}>
                        {msg.username}:
                      </span>

                      <span>
                        {inlineTokens.map((token, idx) => {
                          if (token.type === 'text') {
                            return (
                              <span key={idx}>
                                {renderMessageText(token.value, Boolean(msg.bits && msg.bits > 0))}
                              </span>
                            );
                          }
                          if (token.type === 'bttv') {
                            return (
                              <EmoteToken
                                key={idx}
                                emote={token.emote}
                                sizeClass={scale.emote}
                                reloadNonce={emoteReloadNonce}
                              />
                            );
                          }
                          return (
                            <TwitchEmoteToken
                              key={idx}
                              id={token.id}
                              code={token.code}
                              url={token.url}
                              previewUrl={token.previewUrl}
                              channelName={token.channelName || channelDisplayName}
                              sizeClass={scale.emote}
                              reloadNonce={emoteReloadNonce}
                            />
                          );
                        })}
                      </span>
                    </div>
                  )}

                  {/* Gigantified Emote Power-Up display (3x crisp large emote) */}
                  {gigantifiedToken && (
                    <div
                      data-testid="chat-gigantified-emote"
                      className="mt-1.5 flex items-center"
                    >
                      {gigantifiedToken.type === 'bttv' ? (
                        <EmoteToken
                          emote={gigantifiedToken.emote}
                          sizeClass="h-20"
                          highRes
                          reloadNonce={emoteReloadNonce}
                        />
                      ) : gigantifiedToken.type === 'twitch-emote' ? (
                        <TwitchEmoteToken
                          id={gigantifiedToken.id}
                          code={gigantifiedToken.code}
                          url={gigantifiedToken.url}
                          previewUrl={gigantifiedToken.previewUrl}
                          channelName={gigantifiedToken.channelName || channelDisplayName}
                          sizeClass="h-20"
                          highRes
                          reloadNonce={emoteReloadNonce}
                        />
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Chatterino-style Scroll Pause Banner */}
        {isScrollPaused && (
          <div className="absolute inset-x-3 bottom-3 z-20 flex justify-center pointer-events-none">
            <button
              ref={scrollPausedBtnRef}
              type="button"
              data-testid="chat-scroll-paused-btn"
              onClick={scrollToBottom}
              className="tv-focusable pointer-events-auto inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0D1119]/95 hover:bg-[#7C5CFF] border border-white/25 text-xs font-semibold text-white shadow-xl backdrop-blur-md transition-colors"
            >
              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
              {unreadCount > 0
                ? `Chat paused · ${unreadCount} new ${unreadCount === 1 ? 'message' : 'messages'}`
                : 'Chat paused · Jump to bottom'}
            </button>
          </div>
        )}
      </div>

      {/* Multi-Tab Emote Quick Picker (Twitch, Sub Emotes, All Channels, BTTV/7TV) */}
      {showEmotePicker && (
        <div
          data-testid="chat-emote-picker"
          data-tv-scope="true"
          className="shrink-0 border-t border-white/15 bg-[#0B0E14]/98 px-3 py-2.5 max-h-64 flex flex-col gap-2 shadow-2xl"
        >
          {/* Header & Tab Strip */}
          <div className="flex flex-col gap-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono font-semibold text-slate-300 truncate min-w-0">
                Emote Menu · {channelDisplayName}
              </span>
              <button
                type="button"
                data-testid="chat-emote-picker-close-btn"
                onClick={() => closeEmotePicker(true)}
                className="tv-focusable shrink-0 text-xs text-slate-400 hover:text-white rounded px-1.5 py-0.5 bg-white/5 hover:bg-white/10 border border-white/10"
              >
                Close
              </button>
            </div>

            <div
              role="tablist"
              aria-label="Emote categories"
              className="grid grid-cols-4 gap-1 bg-white/[0.04] p-1 rounded-lg border border-white/10"
            >
              <button
                type="button"
                role="tab"
                data-testid="emote-tab-twitch"
                data-tv-autofocus={activeEmoteTab === 'twitch' ? 'true' : undefined}
                aria-selected={activeEmoteTab === 'twitch'}
                onClick={() => setActiveEmoteTab('twitch')}
                className={`tv-focusable px-1.5 py-1 rounded text-[11px] font-semibold truncate transition-colors ${
                  activeEmoteTab === 'twitch'
                    ? 'bg-[#7C5CFF] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                Twitch
              </button>
              <button
                type="button"
                role="tab"
                data-testid="emote-tab-sub"
                data-tv-autofocus={activeEmoteTab === 'sub' ? 'true' : undefined}
                aria-selected={activeEmoteTab === 'sub'}
                onClick={() => setActiveEmoteTab('sub')}
                className={`tv-focusable px-1.5 py-1 rounded text-[11px] font-semibold truncate transition-colors ${
                  activeEmoteTab === 'sub'
                    ? 'bg-[#7C5CFF] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                Sub Emotes
              </button>
              <button
                type="button"
                role="tab"
                data-testid="emote-tab-all-channels"
                data-tv-autofocus={activeEmoteTab === 'all-channels' ? 'true' : undefined}
                aria-selected={activeEmoteTab === 'all-channels'}
                onClick={() => setActiveEmoteTab('all-channels')}
                className={`tv-focusable px-1.5 py-1 rounded text-[11px] font-semibold truncate transition-colors ${
                  activeEmoteTab === 'all-channels'
                    ? 'bg-[#7C5CFF] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                All Channels
              </button>
              <button
                type="button"
                role="tab"
                data-testid="emote-tab-bttv"
                data-tv-autofocus={activeEmoteTab === 'bttv' ? 'true' : undefined}
                aria-selected={activeEmoteTab === 'bttv'}
                onClick={() => setActiveEmoteTab('bttv')}
                className={`tv-focusable px-1.5 py-1 rounded text-[11px] font-semibold truncate transition-colors ${
                  activeEmoteTab === 'bttv'
                    ? 'bg-[#7C5CFF] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                BTTV / 7TV
              </button>
            </div>
          </div>

          {/* Scrollable Tab Panel Content */}
          <div
            data-testid={`emote-tabpanel-${activeEmoteTab}`}
            className="-mx-2 px-2 py-1.5 overflow-y-auto tv-scroll space-y-2.5 max-h-44"
          >
            {activeEmoteTab === 'twitch' && (
              <div data-testid="emote-section-twitch-global">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    Global Twitch Emotes ({GLOBAL_TWITCH_EMOTES.length})
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {GLOBAL_TWITCH_EMOTES.map((emote) => (
                    <button
                      key={`twitch-${emote.id}-${emote.code}`}
                      type="button"
                      data-testid={`emote-item-${emote.code}`}
                      onClick={() => insertEmote(emote.code)}
                      className="tv-focusable flex items-center gap-1 px-2 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/10 text-xs text-slate-200"
                    >
                      <EmoteToken emote={emote} sizeClass="h-5" reloadNonce={emoteReloadNonce} />
                      <span className="font-mono text-[11px]">{emote.code}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeEmoteTab === 'sub' && (
              <div data-testid="emote-section-channel-sub">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-violet-300">
                    {channelDisplayName} Sub Emotes ({currentChannelSubEmotes.length})
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    Currently Watching
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {currentChannelSubEmotes.map((emote) => (
                    <button
                      key={`sub-${emote.id}-${emote.code}`}
                      type="button"
                      data-testid={`emote-item-${emote.code}`}
                      onClick={() => insertEmote(emote.code)}
                      className="tv-focusable flex items-center gap-1 px-2 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/10 text-xs text-slate-200"
                    >
                      <EmoteToken emote={emote} sizeClass="h-5" reloadNonce={emoteReloadNonce} />
                      <span className="font-mono text-[11px]">{emote.code}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeEmoteTab === 'all-channels' && (
              <div data-testid="emote-section-all-channels" className="space-y-3">
                {allChannelsEmoteGroups.map((group) => (
                  <div
                    key={group.channelLogin}
                    data-testid={`emote-group-${group.channelLogin}`}
                    className="rounded-lg bg-white/[0.03] border border-white/10 p-2"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-[11px] font-semibold text-white truncate">
                        {group.channelDisplayName}
                      </span>
                      <span className="text-[10px] font-mono text-violet-300 shrink-0">
                        {group.tierLabel}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {group.emotes.map((emote) => (
                        <button
                          key={`all-${group.channelLogin}-${emote.code}`}
                          type="button"
                          data-testid={`emote-item-${emote.code}`}
                          onClick={() => insertEmote(emote.code)}
                          className="tv-focusable flex items-center gap-1 px-2 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/10 text-xs text-slate-200"
                        >
                          <EmoteToken emote={emote} sizeClass="h-5" reloadNonce={emoteReloadNonce} />
                          <span className="font-mono text-[11px]">{emote.code}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeEmoteTab === 'bttv' && (
              <div data-testid="emote-section-bttv-combined" className="space-y-3">
                {/* Channel BTTV / 7TV / FFZ Emotes */}
                <div
                  data-testid="emote-section-channel-bttv"
                  className="rounded-lg bg-white/[0.03] border border-white/10 p-2"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                      {channelDisplayName} Channel BTTV / 7TV ({resolvedChannelBttvEmotes.length})
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">Channel</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {resolvedChannelBttvEmotes.slice(0, 36).map((emote) => (
                      <button
                        key={`ch-bttv-${emote.provider}-${emote.id}-${emote.code}`}
                        type="button"
                        data-testid={`emote-item-${emote.code}`}
                        onClick={() => insertEmote(emote.code)}
                        className="tv-focusable flex items-center gap-1 px-2 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/10 text-xs text-slate-200"
                      >
                        <EmoteToken emote={emote} sizeClass="h-5" reloadNonce={emoteReloadNonce} />
                        <span className="font-mono text-[11px]">{emote.code}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Global BTTV / 7TV / FFZ Emotes */}
                <div
                  data-testid="emote-section-global-bttv"
                  className="rounded-lg bg-white/[0.03] border border-white/10 p-2"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-sky-300">
                      Global BTTV / 7TV ({resolvedGlobalBttvEmotes.length})
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">Global</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {resolvedGlobalBttvEmotes.slice(0, 36).map((emote) => (
                      <button
                        key={`gl-bttv-${emote.provider}-${emote.id}-${emote.code}`}
                        type="button"
                        data-testid={`emote-item-${emote.code}`}
                        onClick={() => insertEmote(emote.code)}
                        className="tv-focusable flex items-center gap-1 px-2 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/10 text-xs text-slate-200"
                      >
                        <EmoteToken emote={emote} sizeClass="h-5" reloadNonce={emoteReloadNonce} />
                        <span className="font-mono text-[11px]">{emote.code}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Local Chat & Emote Composer */}
      <form
        data-testid="chat-composer-bar"
        onSubmit={handleSubmit}
        className="shrink-0 flex items-center gap-2 px-3 py-3 border-t border-white/10 bg-[#0B0E14]/80 rounded-b-xl"
      >
        <button
          ref={emojiToggleBtnRef}
          type="button"
          data-testid="chat-emoji-toggle-btn"
          onClick={() => setShowEmotePicker((prev) => !prev)}
          aria-label="Toggle emote picker"
          aria-expanded={showEmotePicker}
          className={`tv-focusable p-2 rounded-lg border shrink-0 ${
            showEmotePicker
              ? 'bg-[#7C5CFF] border-[#7C5CFF] text-white'
              : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
          }`}
        >
          <Smile className="w-4 h-4" aria-hidden="true" />
        </button>

        <label htmlFor="chat-emote-input" className="sr-only">
          Send a chat message with BTTV, 7TV, or FFZ emotes
        </label>
        <input
          ref={inputRef}
          id="chat-emote-input"
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="type in chat"
          className="tv-focusable flex-1 min-w-0 bg-white/5 border border-white/10 rounded-lg px-2.5 py-2 text-sm text-white placeholder:text-slate-400 focus:border-[#7C5CFF]"
        />

        <button
          type="submit"
          aria-label="Send chat message"
          className="tv-focusable p-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-white shrink-0"
        >
          <Send className="w-4 h-4" aria-hidden="true" />
        </button>
      </form>

      {/* Corner Drag-Resize Grips while in Move & Resize Mode */}
      {isOverlay && isEditingLayout && (
        <>
          <div
            onPointerDown={(e) => startPointerGesture(e, 'nw')}
            title="Drag to resize top-left corner"
            className="absolute top-0 left-0 w-4 h-4 cursor-nwse-resize z-30"
          />
          <div
            onPointerDown={(e) => startPointerGesture(e, 'ne')}
            title="Drag to resize top-right corner"
            className="absolute top-0 right-0 w-4 h-4 cursor-nesw-resize z-30"
          />
          <div
            onPointerDown={(e) => startPointerGesture(e, 'sw')}
            title="Drag to resize bottom-left corner"
            className="absolute bottom-0 left-0 w-4 h-4 cursor-nesw-resize z-30"
          />
          <div
            data-testid="chat-resize-grip-se"
            onPointerDown={(e) => startPointerGesture(e, 'se')}
            title="Drag to resize bottom-right corner"
            className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-30 bg-[#7C5CFF]/80 rounded-tl-md"
          />
        </>
      )}
    </aside>
  );
}
