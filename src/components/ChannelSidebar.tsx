import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Heart,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  X,
} from 'lucide-react';
import type { SidebarSettings, StreamChannel } from '../types/twitch';
import { formatViewerCount } from '../utils/bttvParser';
import { isLoginInList } from '../utils/followState';
import { useChannelHold } from '../hooks/useChannelHold';
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  MAX_PINNED_CHANNELS,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
} from '../utils/localAccountStorage';

interface ChannelSidebarProps {
  pinnedChannels: StreamChannel[];
  followedLiveChannels: StreamChannel[];
  suggestedChannels: StreamChannel[];
  pinnedLogins: string[];
  followedLogins: string[];
  sidebarSettings: SidebarSettings;
  pinLimitNotice: string | null;
  embeddedInPlayer?: boolean;
  drawerOpen?: boolean;
  onClose?: () => void;
  onCloseSidebar?: () => void;
  onToggleMinimize?: () => void;
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onTogglePin: (login: string) => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onResizeWidth: (widthPx: number) => void;
}

interface SidebarPreviewTarget {
  login: string;
  channel: StreamChannel;
  el: HTMLElement;
}

interface SidebarPreviewCoords {
  top: number;
  left: number;
}

function ChannelAvatar({
  channel,
  large = false,
}: {
  channel: StreamChannel;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [channel.avatarUrl]);

  const sizeClass = large ? 'w-10 h-10' : 'w-7 h-7';
  const isOffline = channel.isLive === false;

  if (channel.avatarUrl && !failed) {
    return (
      <img
        src={channel.avatarUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover shrink-0 border border-white/12 bg-[#0B0E14] ${
          isOffline ? 'opacity-55 grayscale-[40%]' : ''
        }`}
      />
    );
  }

  return (
    <span
      className={`${sizeClass} rounded-full flex items-center justify-center ${
        large ? 'text-sm' : 'text-xs'
      } font-bold text-white shrink-0 border border-white/10 ${
        isOffline ? 'opacity-55 grayscale-[40%]' : ''
      }`}
      style={{ backgroundColor: channel.accentColor || '#7C5CFF' }}
      aria-hidden="true"
    >
      {channel.displayName.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ChannelSidebar({
  pinnedChannels,
  followedLiveChannels,
  suggestedChannels,
  pinnedLogins,
  followedLogins,
  sidebarSettings,
  pinLimitNotice,
  embeddedInPlayer = false,
  drawerOpen = true,
  onClose,
  onCloseSidebar,
  onToggleMinimize,
  onSelectChannel,
  onInspectChannel,
  onTogglePin,
  onToggleFollow,
  onResizeWidth,
}: ChannelSidebarProps) {
  const asideRef = useRef<HTMLElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoverTarget, setHoverTarget] = useState<SidebarPreviewTarget | null>(null);
  const [focusTarget, setFocusTarget] = useState<SidebarPreviewTarget | null>(null);
  const [previewCoords, setPreviewCoords] = useState<SidebarPreviewCoords | null>(null);
  const { getHoldHandlers } = useChannelHold(onSelectChannel, onInspectChannel);

  const isMinimized = Boolean(sidebarSettings.minimized);
  const closeHandler = embeddedInPlayer ? onClose : onCloseSidebar;

  const channelsByLogin = useMemo(() => {
    const map = new Map<string, StreamChannel>();
    for (const ch of suggestedChannels) map.set(ch.login, ch);
    for (const ch of followedLiveChannels) map.set(ch.login, ch);
    for (const ch of pinnedChannels) map.set(ch.login, ch);
    return map;
  }, [pinnedChannels, followedLiveChannels, suggestedChannels]);

  const activeTarget = hoverTarget ?? focusTarget;
  const activePreviewChannel = activeTarget
    ? channelsByLogin.get(activeTarget.login) ?? activeTarget.channel
    : null;

  const computePreviewCoords = useCallback((): SidebarPreviewCoords | null => {
    if (!isMinimized || !drawerOpen || !activeTarget || typeof window === 'undefined') {
      return null;
    }
    const el = activeTarget.el;
    if (!el.isConnected) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;

    const asideRect = asideRef.current?.getBoundingClientRect();
    if (asideRect) {
      if (rect.bottom < asideRect.top + 4 || rect.top > asideRect.bottom - 4) {
        return null;
      }
    }

    const cardHeightEstimate = 86;
    const isVerticalRail = asideRect ? asideRect.width <= 120 : true;
    const anchorRight = isVerticalRail
      ? Math.max(rect.right, Math.min(asideRect?.right ?? rect.right, rect.right + 14))
      : rect.right;

    const idealTop = rect.top + rect.height / 2 - cardHeightEstimate / 2;
    const clampedTop = Math.max(
      16,
      Math.min(window.innerHeight - cardHeightEstimate - 16, Math.round(idealTop))
    );
    const left = Math.min(window.innerWidth - 288, Math.round(anchorRight + 10));
    return {
      top: clampedTop,
      left: Math.max(12, left),
    };
  }, [isMinimized, drawerOpen, activeTarget]);

  useEffect(() => {
    if (!isMinimized || !drawerOpen) {
      setHoverTarget(null);
      setFocusTarget(null);
      setPreviewCoords(null);
      return;
    }
    if (!activeTarget) {
      setPreviewCoords(null);
      return;
    }

    const sync = () => {
      const next = computePreviewCoords();
      setPreviewCoords((prev) => {
        if (!next && !prev) return prev;
        if (next && prev && next.top === prev.top && next.left === prev.left) return prev;
        return next;
      });
    };

    sync();

    const asideEl = asideRef.current;
    const drawerPanelEl = asideEl?.parentElement ?? null;
    asideEl?.addEventListener('scroll', sync, { passive: true });
    asideEl?.addEventListener('transitionend', sync);
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync, { passive: true });
    drawerPanelEl?.addEventListener('transitionend', sync);

    // Track slide-in animation frames smoothly when drawer opens or focus scrolls
    let rafId = 0;
    const startedAt = performance.now();
    const pump = () => {
      sync();
      if (performance.now() - startedAt < 360) {
        rafId = window.requestAnimationFrame(pump);
      }
    };
    rafId = window.requestAnimationFrame(pump);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      asideEl?.removeEventListener('scroll', sync);
      asideEl?.removeEventListener('transitionend', sync);
      window.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      drawerPanelEl?.removeEventListener('transitionend', sync);
    };
  }, [isMinimized, drawerOpen, activeTarget, computePreviewCoords]);

  const setHoveredElement = (channel: StreamChannel, el: HTMLElement | null) => {
    if (!isMinimized || !el) return;
    setHoverTarget({ login: channel.login, channel, el });
  };

  const clearHoveredChannel = (login: string) => {
    setHoverTarget((curr) => (curr?.login === login ? null : curr));
  };

  const setFocusedElement = (channel: StreamChannel, el: HTMLElement | null) => {
    if (!isMinimized || !el) return;
    setFocusTarget({ login: channel.login, channel, el });
  };

  const clearFocusedChannel = (login: string) => {
    setFocusTarget((curr) => (curr?.login === login ? null : curr));
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMinimized) return;
    e.preventDefault();
    setIsDragging(true);
    const startLeft = asideRef.current?.getBoundingClientRect().left ?? 0;

    const handleMove = (moveEvent: PointerEvent) => {
      const nextWidth = clampSidebarWidth(moveEvent.clientX - startLeft);
      onResizeWidth(nextWidth);
    };

    const handleUp = () => {
      setIsDragging(false);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const renderMinimizedSection = (
    channels: StreamChannel[],
    keyPrefix: string,
    roleNoun: string,
    sectionTestId: string
  ) => {
    if (channels.length === 0) return null;
    return (
      <ul
        data-testid={sectionTestId}
        className="flex flex-row lg:flex-col items-center gap-2 pt-2.5 border-t border-white/8 first:pt-0 first:border-t-0 flex-wrap lg:flex-nowrap justify-center"
      >
        {channels.map((channel) => {
          const isLive = channel.isLive !== false;
          const isHighlighted = activePreviewChannel?.login === channel.login;
          const holdHandlers = getHoldHandlers(channel);
          return (
            <li key={`${keyPrefix}-${channel.login}`} className="shrink-0">
              <button
                type="button"
                {...holdHandlers}
                data-testid={`sidebar-mini-item-${channel.login}`}
                onMouseEnter={(e) => setHoveredElement(channel, e.currentTarget)}
                onMouseLeave={() => clearHoveredChannel(channel.login)}
                onFocus={(e) => {
                  setFocusedElement(channel, e.currentTarget);
                }}
                onBlur={() => {
                  clearFocusedChannel(channel.login);
                }}
                aria-label={`Watch ${roleNoun} channel ${channel.displayName} (${
                  isLive ? channel.category : 'Offline'
                })`}
                className={`tv-focusable relative w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                  isHighlighted
                    ? 'bg-white/12 ring-2 ring-[#7C5CFF]'
                    : 'hover:bg-white/8'
                }`}
              >
                <ChannelAvatar channel={channel} large />
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <aside
      ref={asideRef}
      data-testid="channel-sidebar"
      data-minimized={isMinimized ? 'true' : 'false'}
      role={embeddedInPlayer && drawerOpen ? 'dialog' : undefined}
      aria-label="Followed and suggested channels"
      className={
        embeddedInPlayer
          ? `relative ${
              isMinimized ? 'w-[68px]' : 'w-[var(--cc-sidebar-w,280px)] max-w-[85vw]'
            } h-full shrink-0 bg-[#10141D]/95 backdrop-blur-md border-r border-white/12 overflow-y-auto tv-scroll flex flex-col justify-between shadow-2xl transition-[width] duration-200`
          : `relative ${
              isMinimized ? 'w-full lg:w-[68px]' : 'w-full lg:w-[var(--cc-sidebar-w,280px)]'
            } shrink-0 bg-[#10141D] border-b lg:border-b-0 lg:border-r border-white/8 lg:sticky lg:top-18 lg:max-h-[calc(100vh-4.5rem)] lg:overflow-y-auto tv-scroll flex flex-col justify-between transition-[width] duration-200`
      }
    >
      <div className={isMinimized ? 'px-2 py-3 space-y-3' : 'px-3 py-3.5 space-y-5'}>
        {/* Top Sidebar Toolbar: Minimize to Avatars + Close */}
        <div
          className={`flex items-center border-b border-white/8 pb-2.5 ${
            isMinimized ? 'flex-col gap-1.5' : 'justify-between px-1.5 gap-2'
          }`}
        >
          {!isMinimized && (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Channels
            </span>
          )}

          <div className={`flex items-center ${isMinimized ? 'flex-col gap-1.5' : 'gap-1'}`}>
            {onToggleMinimize && (
              <button
                type="button"
                data-tv-autofocus={embeddedInPlayer && isMinimized ? 'true' : undefined}
                data-testid={isMinimized ? 'sidebar-expand-btn' : 'sidebar-minimize-btn'}
                onClick={onToggleMinimize}
                aria-label={
                  isMinimized ? 'Expand channels sidebar' : 'Minimize sidebar to avatars'
                }
                title={isMinimized ? 'Expand sidebar' : 'Minimize to avatars'}
                className="tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white/[0.04] hover:bg-white/12 border border-white/10 text-slate-300 hover:text-white transition-colors"
              >
                {isMinimized ? (
                  <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            )}

            {closeHandler && (
              <button
                type="button"
                data-tv-autofocus={embeddedInPlayer && !isMinimized ? 'true' : undefined}
                data-testid={embeddedInPlayer ? 'player-channels-close-btn' : 'sidebar-close-btn'}
                onClick={closeHandler}
                aria-label="Close channels sidebar"
                title="Close sidebar"
                className="tv-focusable inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white/[0.04] hover:bg-white/12 border border-white/10 text-slate-300 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {isMinimized ? (
          <div className="space-y-3">
            {sidebarSettings.showPinned &&
              renderMinimizedSection(pinnedChannels, 'm-pin', 'pinned', 'sidebar-pinned-section')}
            {renderMinimizedSection(
              followedLiveChannels,
              'm-fol',
              'followed',
              'sidebar-followed-section'
            )}
            {sidebarSettings.showSuggestions &&
              renderMinimizedSection(
                suggestedChannels,
                'm-sug',
                'suggested',
                'sidebar-suggestions-section'
              )}
          </div>
        ) : (
          <>
            {pinLimitNotice && (
              <div
                role="status"
                data-testid="sidebar-pin-limit-notice"
                className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200 leading-snug"
              >
                {pinLimitNotice}
              </div>
            )}

            {/* Top: Pinned Channels (up to 3) */}
            {sidebarSettings.showPinned && (
              <section
                data-testid="sidebar-pinned-section"
                aria-label="Pinned channels"
                className="space-y-2"
              >
                <div className="flex items-center justify-between px-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Pinned
                  </h2>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {pinnedChannels.length}/{MAX_PINNED_CHANNELS}
                  </span>
                </div>

                {pinnedChannels.length === 0 ? (
                  <p className="px-2 py-1.5 text-xs text-slate-500 leading-relaxed">
                    Pin up to {MAX_PINNED_CHANNELS} favorite channels to keep them at the top.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {pinnedChannels.map((channel) => {
                      const isLive = channel.isLive !== false;
                      return (
                        <li key={`pin-${channel.login}`} className="flex items-center gap-1">
                          <button
                            type="button"
                            {...getHoldHandlers(channel)}
                            aria-label={`Watch pinned channel ${channel.displayName}`}
                            className="tv-focusable flex-1 min-w-0 flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-white/6 text-left"
                          >
                            <ChannelAvatar channel={channel} />
                            <span className="flex-1 min-w-0">
                              <span className="block text-sm font-medium text-white truncate">
                                {channel.displayName}
                              </span>
                              <span className="block text-[11px] text-slate-400 truncate">
                                {isLive ? channel.category : 'Offline'}
                              </span>
                            </span>
                            <span
                              className={`text-[11px] font-mono tabular-nums shrink-0 ${
                                isLive ? 'text-rose-400' : 'text-slate-500'
                              }`}
                            >
                              {isLive
                                ? channel.viewers > 0
                                  ? formatViewerCount(channel.viewers)
                                  : 'LIVE'
                                : 'OFF'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onTogglePin(channel.login)}
                            aria-label={`Unpin ${channel.displayName}`}
                            title="Unpin channel"
                            className="tv-focusable p-2 rounded-lg text-[#C4B5FD] hover:text-white hover:bg-white/8 shrink-0"
                          >
                            <PinOff className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {/* Middle: Live Followed Channels */}
            <section
              data-testid="sidebar-followed-section"
              aria-label="Followed live channels"
              className="space-y-2 pt-3 border-t border-white/8 first:pt-0 first:border-t-0"
            >
              <div className="flex items-center justify-between px-2">
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Followed Live
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {followedLiveChannels.length}
                </span>
              </div>

              {followedLiveChannels.length === 0 ? (
                <p className="px-2 py-1.5 text-xs text-slate-500 leading-relaxed">
                  {sidebarSettings.showPinned && pinnedChannels.length > 0
                    ? 'All live followed channels are pinned above.'
                    : 'No live followed channels right now.'}
                </p>
              ) : (
                <ul className="space-y-1">
                  {followedLiveChannels.map((channel) => {
                    const isPinned = isLoginInList(pinnedLogins, channel.login);
                    return (
                      <li key={`fol-${channel.login}`} className="flex items-center gap-1">
                        <button
                          type="button"
                          {...getHoldHandlers(channel)}
                          aria-label={`Watch followed channel ${channel.displayName}`}
                          className="tv-focusable flex-1 min-w-0 flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-white/6 text-left"
                        >
                          <ChannelAvatar channel={channel} />
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm font-medium text-white truncate">
                              {channel.displayName}
                            </span>
                            <span className="block text-[11px] text-slate-400 truncate">
                              {channel.category}
                            </span>
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-rose-400 shrink-0">
                            {channel.viewers > 0 ? formatViewerCount(channel.viewers) : 'LIVE'}
                          </span>
                        </button>

                        {sidebarSettings.showPinned && (
                          <button
                            type="button"
                            onClick={() => onTogglePin(channel.login)}
                            aria-label={
                              isPinned
                                ? `Unpin ${channel.displayName}`
                                : `Pin ${channel.displayName}`
                            }
                            title={isPinned ? 'Unpin channel' : 'Pin to top (max 3)'}
                            className="tv-focusable p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/8 shrink-0"
                          >
                            <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      {/* Bottom: Suggested Live Channels (expanded mode only; minimized renders above inline) */}
      {!isMinimized && sidebarSettings.showSuggestions && (
        <section
          data-testid="sidebar-suggestions-section"
          aria-label="Suggested channels"
          className="px-3 py-4 border-t border-white/8 space-y-2 bg-[#0D1119]"
        >
          <div className="flex items-center justify-between px-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Suggestions
            </h2>
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              Live
            </span>
          </div>

          {suggestedChannels.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-slate-500">
              No additional live suggestions right now.
            </p>
          ) : (
            <ul className="space-y-1">
              {suggestedChannels.map((channel) => {
                const isFollowed = isLoginInList(followedLogins, channel.login);
                const isPinned = isLoginInList(pinnedLogins, channel.login);
                return (
                  <li key={`sug-${channel.login}`} className="flex items-center gap-1">
                    <button
                      type="button"
                      {...getHoldHandlers(channel)}
                      aria-label={`Watch suggested channel ${channel.displayName}`}
                      className="tv-focusable flex-1 min-w-0 flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-white/6 text-left"
                    >
                      <ChannelAvatar channel={channel} />
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium text-slate-100 truncate">
                          {channel.displayName}
                        </span>
                        <span className="block text-[11px] text-slate-400 truncate">
                          {channel.category}
                        </span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-300 shrink-0">
                        {formatViewerCount(channel.viewers)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleFollow(channel)}
                      aria-label={
                        isFollowed
                          ? `Unfollow ${channel.displayName}`
                          : `Follow ${channel.displayName}`
                      }
                      title={isFollowed ? 'Following' : 'Follow'}
                      className={`tv-focusable p-2 rounded-lg shrink-0 ${
                        isFollowed
                          ? 'text-[#C4B5FD] bg-[#7C5CFF]/20'
                          : 'text-slate-400 hover:text-white hover:bg-white/8'
                      }`}
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${isFollowed ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>

                    {sidebarSettings.showPinned && (
                      <button
                        type="button"
                        onClick={() => onTogglePin(channel.login)}
                        aria-label={
                          isPinned
                            ? `Unpin ${channel.displayName}`
                            : `Pin ${channel.displayName}`
                        }
                        title={isPinned ? 'Unpin channel' : 'Pin to top (max 3)'}
                        className={`tv-focusable p-2 rounded-lg shrink-0 ${
                          isPinned
                            ? 'text-[#C4B5FD] bg-[#7C5CFF]/20'
                            : 'text-slate-400 hover:text-white hover:bg-white/8'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Draggable Desktop Resize Handle (only when expanded) */}
      {!isMinimized && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize channel sidebar"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarSettings.widthPx}
          data-testid="sidebar-resize-handle"
          onPointerDown={handleResizePointerDown}
          onDoubleClick={() => onResizeWidth(DEFAULT_SIDEBAR_WIDTH)}
          title="Drag to resize sidebar (double-click to reset)"
          className={`hidden lg:block absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize transition-colors z-20 ${
            isDragging ? 'bg-[#7C5CFF]' : 'hover:bg-[#7C5CFF]/70'
          }`}
        />
      )}

      {/* Twitch-Style Floating Hover / Focus Preview Card when Minimized (portaled to escape drawer clipping) */}
      {isMinimized &&
        drawerOpen &&
        activePreviewChannel &&
        previewCoords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            data-testid="sidebar-hover-preview-card"
            data-channel-login={activePreviewChannel.login}
            style={{ top: previewCoords.top, left: previewCoords.left }}
            className="pointer-events-none fixed z-[70] w-[276px] max-w-[calc(100vw-96px)] rounded-lg bg-[#1F1F23]/98 border border-white/12 px-3.5 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.72)] backdrop-blur-md cc-tooltip-pop"
          >
            <div className="text-[13px] font-semibold text-[#B49BFF] truncate">
              {activePreviewChannel.displayName}
              {activePreviewChannel.isLive !== false ? (
                activePreviewChannel.category ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span>{activePreviewChannel.category}</span>
                  </>
                ) : null
              ) : (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>Offline</span>
                </>
              )}
            </div>
            <p className="text-[13px] font-medium text-[#F1F5F9] leading-snug line-clamp-2 mt-0.5">
              {activePreviewChannel.title || 'Live stream'}
            </p>
            <div className="flex items-center gap-1.5 text-xs text-slate-300 mt-1.5 font-mono tabular-nums">
              {activePreviewChannel.isLive !== false ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" aria-hidden="true" />
                  <span>
                    Live |{' '}
                    {activePreviewChannel.viewers > 0
                      ? `${formatViewerCount(activePreviewChannel.viewers)} viewers`
                      : 'Live now'}
                  </span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-slate-500 shrink-0" aria-hidden="true" />
                  <span className="text-slate-400">Offline</span>
                </>
              )}
            </div>
          </div>,
          document.body
        )}
    </aside>
  );
}
