import { useState } from 'react';
import { Eye, Heart, Pin, RefreshCw } from 'lucide-react';
import type { StreamChannel, VideoPreviewSettings } from '../types/twitch';
import { formatViewerCount } from '../utils/bttvParser';
import { isLoginInList } from '../utils/followState';
import { useChannelHold } from '../hooks/useChannelHold';
import { LiveStreamPreview } from './LiveStreamPreview';

interface BrowseViewProps {
  channels: StreamChannel[];
  followedLogins: string[];
  pinnedLogins: string[];
  hiddenCount?: number;
  pinLimitNotice: string | null;
  isLoadingLive?: boolean;
  liveError?: string | null;
  videoPreview: VideoPreviewSettings;
  onRefreshLive?: () => void;
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onTogglePin: (login: string) => void;
  onHideChannel?: (login: string) => void;
  onToggleHide?: (login: string) => void;
  onUnhideAllChannels?: () => void;
  onUnhideAll?: () => void;
}

export function BrowseView({
  channels,
  followedLogins,
  pinnedLogins,
  hiddenCount = 0,
  pinLimitNotice,
  isLoadingLive,
  liveError,
  videoPreview,
  onRefreshLive,
  onSelectChannel,
  onInspectChannel,
  onUnhideAllChannels,
}: BrowseViewProps) {
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [activePreviewKey, setActivePreviewKey] = useState<string | null>(null);
  const { getHoldHandlers } = useChannelHold(onSelectChannel, onInspectChannel);

  const categories = ['All', ...Array.from(new Set(channels.map((c) => c.category))).slice(0, 7)];

  const filteredChannels =
    activeCategory === 'All'
      ? channels
      : channels.filter((c) => c.category === activeCategory);

  const featured = filteredChannels[0] ?? channels[0];
  const gridChannels = filteredChannels.filter((c) => c.login !== featured?.login);

  if (!featured) {
    return (
      <main className="px-6 lg:px-8 py-12 space-y-6">
        <div className="rounded-2xl bg-[#141923] border border-white/8 p-8 text-center space-y-4">
          <p className="text-base text-slate-300">
            {hiddenCount > 0
              ? `All directory channels are currently hidden (${hiddenCount} hidden).`
              : isLoadingLive
                ? 'Loading live Twitch channels...'
                : 'No live channels available right now.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {hiddenCount > 0 && onUnhideAllChannels && (
              <button
                type="button"
                data-testid="browse-empty-unhide-all-btn"
                onClick={onUnhideAllChannels}
                className="tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white"
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                Restore {hiddenCount} Hidden {hiddenCount === 1 ? 'Channel' : 'Channels'}
              </button>
            )}
            <button
              type="button"
              onClick={onRefreshLive}
              className="tv-focusable inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-semibold text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry Live Directory
            </button>
          </div>
        </div>
      </main>
    );
  }

  const featuredFollowed = isLoginInList(followedLogins, featured.login);
  const featuredPinned = isLoginInList(pinnedLogins, featured.login);

  return (
    <main className="px-6 lg:px-8 py-8 space-y-10">
      {/* Featured Spotlight Banner — Whole box selectable: Press A to Watch, Hold A for Channel Menu */}
      <button
        type="button"
        data-testid="browse-featured-card"
        data-tv-autofocus="true"
        data-browse-login={featured.login}
        {...getHoldHandlers(featured)}
        onMouseEnter={() => setActivePreviewKey(`hero-${featured.login}`)}
        onMouseLeave={() =>
          setActivePreviewKey((curr) => (curr === `hero-${featured.login}` ? null : curr))
        }
        onFocus={() => setActivePreviewKey(`hero-${featured.login}`)}
        onBlur={() =>
          setActivePreviewKey((curr) => (curr === `hero-${featured.login}` ? null : curr))
        }
        aria-label={`Watch featured stream ${featured.displayName}: ${featured.title} (press A to watch, hold A for options)`}
        className="tv-focusable group relative w-full text-left rounded-2xl overflow-hidden bg-[#141923] border border-white/10 focus-visible:border-[#7C5CFF] transition-transform duration-200"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="relative lg:col-span-7 aspect-video lg:aspect-auto lg:min-h-[340px] bg-[#0B0E14] overflow-hidden">
            <LiveStreamPreview
              channelLogin={featured.login}
              displayName={featured.displayName}
              thumbnail={featured.thumbnail}
              enabled={videoPreview.enabled}
              active={activePreviewKey === `hero-${featured.login}`}
              previewQuality={videoPreview.quality}
              imgClassName="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#141923] via-transparent to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-[#141923]/40 lg:to-[#141923]" />
            <div className="pointer-events-none absolute bottom-3.5 left-4 flex items-center gap-2 text-xs font-mono tabular-nums text-white bg-black/70 backdrop-blur-sm px-2.5 py-1 rounded-md border border-white/10">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
              <span className="font-semibold text-rose-400">LIVE</span>
              <span aria-hidden="true">·</span>
              <span>{formatViewerCount(featured.viewers)} viewers</span>
              <span aria-hidden="true">·</span>
              <span>{featured.resolution}</span>
            </div>
          </div>

          <div className="lg:col-span-5 p-6 lg:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-300">
                  <span className="font-semibold text-[#C4B5FD] uppercase tracking-wider">
                    Featured Stream
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{featured.category}</span>
                </div>

                <div className="flex items-center gap-1.5">
                  {featuredPinned && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#7C5CFF]/20 border border-[#7C5CFF]/40 text-[11px] font-medium text-[#C4B5FD]">
                      <Pin className="w-3 h-3" aria-hidden="true" />
                      Pinned
                    </span>
                  )}
                  {featuredFollowed && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#7C5CFF]/20 border border-[#7C5CFF]/40 text-[11px] font-medium text-[#C4B5FD]">
                      <Heart className="w-3 h-3 fill-current" aria-hidden="true" />
                      Following
                    </span>
                  )}
                </div>
              </div>

              <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white leading-tight line-clamp-2">
                {featured.title}
              </h1>

              <p className="text-sm text-slate-300">
                <span className="font-semibold text-white">{featured.displayName}</span>
                <span className="text-slate-500 font-mono text-xs ml-2">@{featured.login}</span>
                {featured.tags && featured.tags.length > 0 && (
                  <>
                    {' · '}
                    <span className="text-slate-400">{featured.tags.join(' · ')}</span>
                  </>
                )}
              </p>
            </div>

            <div className="pt-3 border-t border-white/8 flex items-center justify-between gap-3 text-xs text-slate-400">
              <span className="font-medium text-slate-200 group-hover:text-white group-focus-visible:text-[#C4B5FD] transition-colors">
                Press A to Watch Live
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                Hold A for Channel &amp; VODs Menu
              </span>
            </div>
          </div>
        </div>
      </button>

      {pinLimitNotice && (
        <p role="status" className="text-xs text-amber-300">
          {pinLimitNotice}
        </p>
      )}

      {/* Category Filter Row + Live Refresh */}
      <section aria-label="Stream directory" className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/8 pb-4">
          <div className="-mx-2.5 px-2.5 py-2 flex items-center gap-2 overflow-x-auto tv-no-scrollbar">
            {categories.map((category) => {
              const selected = activeCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setActiveCategory(category)}
                  className={`tv-focusable px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                    selected
                      ? 'bg-[#7C5CFF] text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 self-end sm:self-auto shrink-0">
            {liveError ? (
              <span className="text-xs text-amber-300">{liveError}</span>
            ) : (
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {channels.length} live
              </span>
            )}
            {hiddenCount > 0 && onUnhideAllChannels && (
              <button
                type="button"
                data-testid="browse-unhide-all-btn"
                onClick={onUnhideAllChannels}
                className="tv-focusable inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
              >
                <Eye className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                <span>{hiddenCount} hidden · Unhide all</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefreshLive}
              disabled={isLoadingLive}
              aria-label="Refresh live Twitch streams"
              className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingLive ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
        </div>

        {/* 3-Column 10-Foot Stream Grid — Whole Card Selectable (No inner Watch/Pin/Follow/Hide buttons) */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {gridChannels.map((channel) => {
            const isFollowed = isLoginInList(followedLogins, channel.login);
            const isPinned = isLoginInList(pinnedLogins, channel.login);
            const cardKey = `card-${channel.login}`;
            return (
              <button
                key={channel.login}
                type="button"
                data-testid={`browse-card-${channel.login}`}
                data-browse-login={channel.login}
                {...getHoldHandlers(channel)}
                onMouseEnter={() => setActivePreviewKey(cardKey)}
                onMouseLeave={() =>
                  setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                }
                onFocus={() => setActivePreviewKey(cardKey)}
                onBlur={() =>
                  setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                }
                aria-label={`Watch ${channel.displayName}: ${channel.title} (press A to watch, hold A for options)`}
                className="tv-focusable group text-left flex flex-col rounded-xl bg-[#141923] border border-white/8 hover:border-white/20 focus-visible:border-[#7C5CFF] overflow-hidden transition-transform duration-200 focus-visible:scale-[1.015]"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-[#0B0E14]">
                  <LiveStreamPreview
                    channelLogin={channel.login}
                    displayName={channel.displayName}
                    thumbnail={channel.thumbnail}
                    enabled={videoPreview.enabled}
                    active={activePreviewKey === cardKey}
                    previewQuality={videoPreview.quality}
                    imgClassName="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/85 to-transparent" />

                  {(isPinned || isFollowed) && (
                    <div className="pointer-events-none absolute top-2.5 right-2.5 flex items-center gap-1.5">
                      {isPinned && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-sm border border-[#7C5CFF]/50 text-[10px] font-medium text-[#C4B5FD]">
                          <Pin className="w-2.5 h-2.5" aria-hidden="true" />
                          Pinned
                        </span>
                      )}
                      {isFollowed && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-sm border border-[#7C5CFF]/50 text-[10px] font-medium text-[#C4B5FD]">
                          <Heart className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                          Following
                        </span>
                      )}
                    </div>
                  )}

                  <div className="pointer-events-none absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-xs font-mono tabular-nums text-slate-200">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-rose-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />
                      LIVE
                    </span>
                    <span>
                      {formatViewerCount(channel.viewers)} viewers · {channel.resolution}
                    </span>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <h3 className="text-lg font-semibold text-white leading-snug line-clamp-2 group-hover:text-[#E9D5FF] transition-colors">
                      {channel.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-sm text-slate-400">
                      <span className="font-semibold text-slate-100">{channel.displayName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{channel.category}</span>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-white/8 flex items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="font-mono tabular-nums truncate">@{channel.login}</span>
                    <span className="text-[11px] font-mono text-slate-400 group-focus-visible:text-[#C4B5FD] transition-colors">
                      Press A · Hold A for menu
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </main>
  );
}
