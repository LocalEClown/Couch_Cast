import { useMemo, useState } from 'react';
import { Eye, EyeOff, Heart, Pin, PinOff, Play } from 'lucide-react';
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
  videoPreview: VideoPreviewSettings;
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onTogglePin: (login: string) => void;
  onToggleHide?: (login: string) => void;
  onUnhideAll?: () => void;
}

export function BrowseView({
  channels,
  followedLogins,
  pinnedLogins,
  hiddenCount = 0,
  pinLimitNotice,
  videoPreview,
  onSelectChannel,
  onInspectChannel,
  onToggleFollow,
  onTogglePin,
  onToggleHide,
  onUnhideAll,
}: BrowseViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>('All Channels');
  const [activePreviewKey, setActivePreviewKey] = useState<string | null>(null);
  const { getHoldHandlers } = useChannelHold(onSelectChannel, onInspectChannel);

  const categories = useMemo(() => {
    const unique = new Set<string>();
    for (const ch of channels) {
      if (ch.category) unique.add(ch.category);
    }
    return ['All Channels', ...Array.from(unique).slice(0, 6)];
  }, [channels]);

  const featured = channels.find((c) => c.isFeatured) ?? channels[0];
  const filteredChannels =
    selectedCategory === 'All Channels'
      ? channels
      : channels.filter((ch) => ch.category === selectedCategory);

  const isFeaturedFollowed = featured ? isLoginInList(followedLogins, featured.login) : false;
  const isFeaturedPinned = featured ? isLoginInList(pinnedLogins, featured.login) : false;

  return (
    <main className="px-6 lg:px-8 py-8 space-y-10">
      {/* 10-Foot Featured 1080p Hero Banner */}
      {featured && (
        <section
          aria-label="Featured 1080p60 broadcast"
          onMouseEnter={() => setActivePreviewKey(`hero-${featured.login}`)}
          onMouseLeave={() =>
            setActivePreviewKey((curr) => (curr === `hero-${featured.login}` ? null : curr))
          }
          className="relative w-full h-[420px] lg:h-[460px] rounded-2xl overflow-hidden border border-white/10 bg-[#141923]"
        >
          <LiveStreamPreview
            channelLogin={featured.login}
            displayName={featured.displayName}
            thumbnail={featured.thumbnail}
            enabled={videoPreview.enabled}
            active={activePreviewKey === `hero-${featured.login}`}
            previewQuality={videoPreview.quality}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B0E14] via-[#0B0E14]/55 to-transparent" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0B0E14]/90 via-[#0B0E14]/45 to-transparent" />

          <div className="absolute inset-x-0 bottom-0 p-8 lg:p-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-300 font-mono tabular-nums">
                <span className="font-semibold text-rose-400">LIVE</span>
                <span aria-hidden="true">·</span>
                <span>{featured.displayName}</span>
                <span aria-hidden="true">·</span>
                <span>{featured.category}</span>
                <span aria-hidden="true">·</span>
                <span>{formatViewerCount(featured.viewers)} viewers</span>
                <span aria-hidden="true">·</span>
                <span>{featured.resolution}</span>
              </div>

              <h1 className="text-3xl lg:text-4xl font-semibold tracking-tight text-white leading-tight">
                {featured.title}
              </h1>

              <p className="text-sm lg:text-base text-slate-300 max-w-xl">
                Navigate from across the room with D-Pad, keyboard arrows, or game controller. Full 1080p60 playback with translucent BTTV, 7TV &amp; FFZ emote chat overlay.
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                data-tv-autofocus="true"
                {...getHoldHandlers(featured)}
                onFocus={() => setActivePreviewKey(`hero-${featured.login}`)}
                onBlur={() =>
                  setActivePreviewKey((curr) => (curr === `hero-${featured.login}` ? null : curr))
                }
                className="tv-focusable inline-flex items-center gap-2.5 px-6 py-3.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-white font-semibold text-base whitespace-nowrap shrink-0"
              >
                <Play className="w-5 h-5 fill-current" aria-hidden="true" />
                Watch
              </button>

              <button
                type="button"
                onClick={() => onToggleFollow(featured)}
                onFocus={() => setActivePreviewKey(`hero-${featured.login}`)}
                onBlur={() =>
                  setActivePreviewKey((curr) => (curr === `hero-${featured.login}` ? null : curr))
                }
                aria-label={isFeaturedFollowed ? `Unfollow ${featured.displayName}` : `Follow ${featured.displayName}`}
                className="tv-focusable inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-medium text-base whitespace-nowrap shrink-0"
              >
                <Heart
                  className={`w-4 h-4 ${isFeaturedFollowed ? 'fill-current text-[#7C5CFF]' : ''}`}
                  aria-hidden="true"
                />
                {isFeaturedFollowed ? 'Following' : 'Follow'}
              </button>

              <button
                type="button"
                onClick={() => onTogglePin(featured.login)}
                onFocus={() => setActivePreviewKey(`hero-${featured.login}`)}
                onBlur={() =>
                  setActivePreviewKey((curr) => (curr === `hero-${featured.login}` ? null : curr))
                }
                aria-label={isFeaturedPinned ? `Unpin ${featured.displayName}` : `Pin ${featured.displayName} to sidebar`}
                className={`tv-focusable inline-flex items-center gap-2 px-4 py-3.5 rounded-xl border font-medium text-base whitespace-nowrap shrink-0 ${
                  isFeaturedPinned
                    ? 'bg-[#7C5CFF]/25 border-[#7C5CFF]/50 text-[#E9D5FF]'
                    : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
                }`}
              >
                {isFeaturedPinned ? (
                  <PinOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Pin className="w-4 h-4" aria-hidden="true" />
                )}
                {isFeaturedPinned ? 'Pinned' : 'Pin'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Category Filters */}
      <section aria-label="Channel category filters">
        <div
          role="tablist"
          aria-label="Stream categories"
          className="flex flex-wrap items-center gap-2 py-1"
        >
          {categories.map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(category)}
                className={`tv-focusable px-4 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#7C5CFF] text-white'
                    : 'bg-[#141923] text-slate-300 hover:text-white border border-white/8'
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>
      </section>

      {/* Live 1080p Channels Grid */}
      <section aria-label="Live 1080p channels" className="space-y-5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-2xl font-semibold text-white">
            {selectedCategory === 'All Channels' ? 'Live in 1080p60' : selectedCategory}
          </h2>
          <span className="text-sm text-slate-400 font-mono tabular-nums">
            {filteredChannels.length} {filteredChannels.length === 1 ? 'channel' : 'channels'} ·{' '}
            {videoPreview.enabled ? `Focus or hover for ${videoPreview.quality} preview` : 'D-Pad or arrows to navigate'}
          </span>
        </div>

        {pinLimitNotice && (
          <p role="status" className="text-sm text-amber-300">
            {pinLimitNotice}
          </p>
        )}

        {channels.length === 0 ? (
          <div className="rounded-2xl bg-[#141923] border border-white/8 p-12 text-center space-y-4">
            <EyeOff className="w-9 h-9 text-slate-500 mx-auto" aria-hidden="true" />
            <div className="space-y-1">
              <h3 className="text-lg font-semibold text-white">
                {hiddenCount > 0 ? 'All Browse channels are hidden' : 'No live channels available'}
              </h3>
              <p className="text-sm text-slate-400">
                {hiddenCount > 0
                  ? `${hiddenCount} hidden ${hiddenCount === 1 ? 'channel' : 'channels'} can be restored below or in Settings.`
                  : 'Check back soon for live broadcasts.'}
              </p>
            </div>
            {hiddenCount > 0 && onUnhideAll && (
              <button
                type="button"
                data-tv-autofocus="true"
                data-testid="browse-unhide-all-btn"
                onClick={onUnhideAll}
                className="tv-focusable inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white"
              >
                <Eye className="w-4 h-4" aria-hidden="true" />
                Unhide All ({hiddenCount})
              </button>
            )}
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {filteredChannels.map((channel) => {
            const followed = isLoginInList(followedLogins, channel.login);
            const pinned = isLoginInList(pinnedLogins, channel.login);
            const cardKey = `grid-${channel.login}`;
            return (
              <article
                key={channel.id}
                data-browse-login={channel.login}
                onMouseEnter={() => setActivePreviewKey(cardKey)}
                onMouseLeave={() =>
                  setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                }
                className="group flex flex-col rounded-xl bg-[#141923] border border-white/8 overflow-hidden"
              >
                <button
                  type="button"
                  {...getHoldHandlers(channel)}
                  onFocus={() => setActivePreviewKey(cardKey)}
                  onBlur={() =>
                    setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                  }
                  aria-label={`Watch ${channel.displayName} in ${channel.resolution} (hold for channel info)`}
                  className="tv-focusable text-left flex-1 flex flex-col focus-visible:scale-[1.01]"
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
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 to-transparent" />
                    <div className="pointer-events-none absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-xs font-mono tabular-nums text-slate-200">
                      <span className="font-semibold text-rose-400">LIVE</span>
                      <span>
                        {formatViewerCount(channel.viewers)} viewers · {channel.resolution}
                      </span>
                    </div>
                  </div>

                  <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <h3 className="text-lg font-semibold text-white leading-snug line-clamp-2">
                        {channel.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-sm text-slate-400">
                        <span className="font-medium text-slate-200">{channel.displayName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{channel.category}</span>
                      </div>
                    </div>
                  </div>
                </button>

                <div className="px-5 py-3.5 border-t border-white/8 flex items-center justify-between gap-2">
                  <span className="text-xs font-mono tabular-nums text-slate-400 truncate">
                    {channel.fps}fps · BTTV / 7TV
                  </span>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTogglePin(channel.login)}
                      aria-label={pinned ? `Unpin ${channel.displayName}` : `Pin ${channel.displayName}`}
                      className={`tv-focusable inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                        pinned
                          ? 'bg-[#7C5CFF]/20 text-[#C4B5FD] border border-[#7C5CFF]/40'
                          : 'text-slate-300 hover:text-white hover:bg-white/8'
                      }`}
                    >
                      {pinned ? (
                        <PinOff className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {pinned ? 'Pinned' : 'Pin'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleFollow(channel)}
                      aria-label={followed ? `Unfollow ${channel.displayName}` : `Follow ${channel.displayName}`}
                      className={`tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                        followed
                          ? 'bg-[#7C5CFF]/20 text-[#C4B5FD] border border-[#7C5CFF]/40'
                          : 'text-slate-300 hover:text-white hover:bg-white/8'
                      }`}
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${followed ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                      {followed ? 'Following' : 'Follow'}
                    </button>

                    {onToggleHide && (
                      <button
                        type="button"
                        data-testid={`browse-hide-${channel.login}`}
                        onClick={() => onToggleHide(channel.login)}
                        aria-label={`Hide ${channel.displayName} from Browse`}
                        title={`Hide ${channel.displayName} from Browse`}
                        className="tv-focusable p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-white/8 shrink-0"
                      >
                        <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        )}
      </section>
    </main>
  );
}
