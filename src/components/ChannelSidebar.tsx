import { useEffect, useRef, useState } from 'react';
import { Heart, PanelLeft, Pin, PinOff } from 'lucide-react';
import type { SidebarSettings, StreamChannel } from '../types/twitch';
import { formatViewerCount } from '../utils/bttvParser';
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
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onTogglePin: (login: string) => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onResizeWidth: (widthPx: number) => void;
}

function ChannelAvatar({ channel }: { channel: StreamChannel }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [channel.avatarUrl]);

  if (channel.avatarUrl && !failed) {
    return (
      <img
        src={channel.avatarUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-7 h-7 rounded-full object-cover shrink-0 border border-white/12 bg-[#0B0E14]"
      />
    );
  }

  return (
    <span
      className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 border border-white/10"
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
  onSelectChannel,
  onInspectChannel,
  onTogglePin,
  onToggleFollow,
  onResizeWidth,
}: ChannelSidebarProps) {
  const asideRef = useRef<HTMLElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const { getHoldHandlers } = useChannelHold(onSelectChannel, onInspectChannel);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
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

  return (
    <aside
      ref={asideRef}
      data-testid="channel-sidebar"
      role={embeddedInPlayer && drawerOpen ? 'dialog' : undefined}
      aria-label="Followed and suggested channels"
      className={
        embeddedInPlayer
          ? 'relative w-[var(--cc-sidebar-w,280px)] max-w-[85vw] h-full shrink-0 bg-[#10141D]/95 backdrop-blur-md border-r border-white/12 overflow-y-auto tv-scroll flex flex-col justify-between shadow-2xl'
          : 'relative w-full lg:w-[var(--cc-sidebar-w,280px)] shrink-0 bg-[#10141D] border-b lg:border-b-0 lg:border-r border-white/8 lg:sticky lg:top-18 lg:max-h-[calc(100vh-4.5rem)] lg:overflow-y-auto tv-scroll flex flex-col justify-between'
      }
    >
      <div className="px-3 py-4 space-y-6">
        {embeddedInPlayer && (
          <div className="flex items-center justify-between px-2 pb-3 border-b border-white/10">
            <span className="text-sm font-semibold text-white">Channels</span>
            {onClose && (
              <button
                type="button"
                data-tv-autofocus="true"
                data-testid="player-channels-close-btn"
                onClick={onClose}
                aria-label="Close channels sidebar"
                title="Close channels"
                className="tv-focusable inline-flex items-center justify-center w-9 h-9 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-slate-200 hover:text-white transition-colors"
              >
                <PanelLeft className="w-5 h-5 -scale-x-100" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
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
                const isPinned = pinnedLogins.includes(channel.login);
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
      </div>

      {/* Bottom: Suggested Live Channels */}
      {sidebarSettings.showSuggestions && (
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
                const isFollowed = followedLogins.includes(channel.login);
                const isPinned = pinnedLogins.includes(channel.login);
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

      {/* Draggable Desktop Resize Handle */}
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
    </aside>
  );
}
