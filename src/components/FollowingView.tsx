import { useState } from 'react';
import { HeartOff, Pin, PinOff, Play, RefreshCw, Search, Tv } from 'lucide-react';
import type { StreamChannel, VideoPreviewSettings } from '../types/twitch';
import { formatViewerCount } from '../utils/bttvParser';
import { isLoginInList } from '../utils/followState';
import { useChannelHold } from '../hooks/useChannelHold';
import { LiveStreamPreview } from './LiveStreamPreview';

interface FollowingViewProps {
  followedChannels: StreamChannel[];
  pinnedLogins: string[];
  pinLimitNotice: string | null;
  videoPreview: VideoPreviewSettings;
  isSyncing: boolean;
  isOAuthSynced: boolean;
  onRefreshFollowed: () => void;
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onUnfollow: (login: string) => void;
  onTogglePin: (login: string) => void;
  onGoBrowse: () => void;
  onGoSearch: () => void;
}

export function FollowingView({
  followedChannels,
  pinnedLogins,
  pinLimitNotice,
  videoPreview,
  isSyncing,
  isOAuthSynced,
  onRefreshFollowed,
  onSelectChannel,
  onInspectChannel,
  onUnfollow,
  onTogglePin,
  onGoBrowse,
  onGoSearch,
}: FollowingViewProps) {
  const [hoveredLogin, setHoveredLogin] = useState<string | null>(null);
  const { getHoldHandlers } = useChannelHold(onSelectChannel, onInspectChannel);

  const liveCount = followedChannels.filter((c) => c.isLive !== false).length;

  return (
    <main className="px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-white/10 pb-6">
        <div className="space-y-1.5">
          <h1 className="text-3xl font-semibold text-white">Followed</h1>
          <p className="text-sm text-slate-400 font-mono tabular-nums">
            {followedChannels.length} {followedChannels.length === 1 ? 'channel' : 'channels'} ·{' '}
            {liveCount} live now ·{' '}
            {isOAuthSynced ? 'Synced with Twitch Account' : 'Live status checked via Twitch directory'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-testid="refresh-followed-btn"
            aria-busy={isSyncing}
            onClick={() => {
              if (!isSyncing) onRefreshFollowed();
            }}
            className={`tv-focusable inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#141923] hover:bg-white/10 border border-white/10 text-sm font-medium text-slate-200 whitespace-nowrap shrink-0 ${
              isSyncing ? 'opacity-60 cursor-wait' : ''
            }`}
          >
            <RefreshCw
              className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isSyncing ? 'Syncing...' : 'Refresh Live Status'}
          </button>
        </div>
      </div>

      {pinLimitNotice && (
        <p role="status" className="text-sm text-amber-300">
          {pinLimitNotice}
        </p>
      )}

      {followedChannels.length === 0 ? (
        <section className="rounded-2xl bg-[#141923] border border-white/8 p-12 text-center space-y-4">
          <Tv className="w-10 h-10 text-slate-500 mx-auto" aria-hidden="true" />
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-xl font-semibold text-white">No followed channels yet</h2>
            <p className="text-sm text-slate-400">
              Follow channels from Browse or use the Search tab to find and follow any Twitch streamer.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              data-tv-autofocus="true"
              onClick={onGoBrowse}
              className="tv-focusable inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white"
            >
              Browse Streams
            </button>
            <button
              type="button"
              onClick={onGoSearch}
              className="tv-focusable inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-semibold text-white"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              Search Channels
            </button>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {followedChannels.map((channel, index) => {
            const isLive = channel.isLive !== false;
            const isPinned = isLoginInList(pinnedLogins, channel.login);
            return (
              <article
                key={channel.login}
                data-followed-login={channel.login}
                data-channel-live={isLive ? 'true' : 'false'}
                onMouseEnter={() => {
                  if (isLive) setHoveredLogin(channel.login);
                }}
                onMouseLeave={() =>
                  setHoveredLogin((curr) => (curr === channel.login ? null : curr))
                }
                className="rounded-xl bg-[#141923] border border-white/8 overflow-hidden flex flex-col"
              >
                <div className="relative aspect-video bg-[#0B0E14] overflow-hidden">
                  <LiveStreamPreview
                    channelLogin={channel.login}
                    displayName={channel.displayName}
                    thumbnail={channel.thumbnail}
                    enabled={videoPreview.enabled && isLive}
                    active={hoveredLogin === channel.login && isLive}
                    previewQuality={videoPreview.quality}
                    imgClassName={`w-full h-full object-cover ${isLive ? '' : 'opacity-45 grayscale'}`}
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/85 to-transparent" />
                  <div className="pointer-events-none absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-xs font-mono tabular-nums text-slate-200">
                    <span className={isLive ? 'text-rose-400 font-semibold' : 'text-slate-400 font-medium'}>
                      {isLive ? 'LIVE' : 'OFFLINE'}
                    </span>
                    <span>
                      {isLive && channel.viewers > 0
                        ? `${formatViewerCount(channel.viewers)} viewers · ${channel.resolution}`
                        : isLive
                          ? channel.resolution
                          : 'Offline'}
                    </span>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-lg font-semibold text-white truncate">
                        {channel.displayName}
                      </h2>
                      <span className="text-xs font-mono text-slate-400 truncate">
                        {channel.category}
                      </span>
                    </div>
                    <p className="text-sm text-slate-400 line-clamp-2">{channel.title}</p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/8">
                    <button
                      type="button"
                      data-tv-autofocus={index === 0 ? 'true' : undefined}
                      {...getHoldHandlers(channel)}
                      onFocus={() => {
                        if (isLive) setHoveredLogin(channel.login);
                      }}
                      onBlur={() =>
                        setHoveredLogin((curr) => (curr === channel.login ? null : curr))
                      }
                      className="tv-focusable inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-medium text-white whitespace-nowrap"
                    >
                      <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                      {isLive ? 'Watch' : 'Open Chat'}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onTogglePin(channel.login)}
                        aria-label={isPinned ? `Unpin ${channel.displayName}` : `Pin ${channel.displayName}`}
                        className={`tv-focusable inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap ${
                          isPinned
                            ? 'bg-[#7C5CFF]/20 text-[#C4B5FD] border border-[#7C5CFF]/40'
                            : 'text-slate-300 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        {isPinned ? (
                          <PinOff className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {isPinned ? 'Pinned' : 'Pin'}
                      </button>

                      {!channel.isAccountFollow ? (
                        <button
                          type="button"
                          onClick={() => onUnfollow(channel.login)}
                          aria-label={`Remove ${channel.displayName} from Following`}
                          className="tv-focusable inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-rose-300 hover:bg-white/5 whitespace-nowrap"
                        >
                          <HeartOff className="w-3.5 h-3.5" aria-hidden="true" />
                          Remove
                        </button>
                      ) : (
                        <span className="text-xs font-mono text-slate-400 whitespace-nowrap">
                          Twitch Follow
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
