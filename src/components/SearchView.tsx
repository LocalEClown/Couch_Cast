import { useEffect, useMemo, useState } from 'react';
import { Heart, Loader2, Pin, PinOff, Play, Search, Tv, X } from 'lucide-react';
import type { StreamChannel, VideoPreviewSettings } from '../types/twitch';
import { createCustomChannel } from '../data/channels';
import { formatViewerCount, validateChannelLogin } from '../utils/bttvParser';
import { isLoginInList } from '../utils/followState';
import { logOperationError } from '../utils/errorLogger';
import { readJsonResponse } from '../utils/safeJson';
import { useChannelHold } from '../hooks/useChannelHold';
import { LiveStreamPreview } from './LiveStreamPreview';

interface SearchViewProps {
  directoryChannels: StreamChannel[];
  followedChannels: StreamChannel[];
  followedLogins: string[];
  pinnedLogins: string[];
  pinLimitNotice: string | null;
  videoPreview: VideoPreviewSettings;
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onTogglePin: (login: string) => void;
}

export function SearchView({
  directoryChannels,
  followedChannels,
  followedLogins,
  pinnedLogins,
  pinLimitNotice,
  videoPreview,
  onSelectChannel,
  onInspectChannel,
  onToggleFollow,
  onTogglePin,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [lookupChannel, setLookupChannel] = useState<StreamChannel | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [activePreviewKey, setActivePreviewKey] = useState<string | null>(null);
  const { getHoldHandlers } = useChannelHold(onSelectChannel, onInspectChannel);

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();

  // Combine directory + followed channels without duplicates for instant search filtering
  const searchablePool = useMemo<StreamChannel[]>(() => {
    const map = new Map<string, StreamChannel>();
    for (const ch of directoryChannels) {
      map.set(ch.login, ch);
    }
    for (const ch of followedChannels) {
      if (!map.has(ch.login)) {
        map.set(ch.login, ch);
      }
    }
    return Array.from(map.values());
  }, [directoryChannels, followedChannels]);

  const matchingChannels = useMemo<StreamChannel[]>(() => {
    if (!normalizedQuery) return directoryChannels;
    return searchablePool.filter((ch) => {
      return (
        ch.login.toLowerCase().includes(normalizedQuery) ||
        ch.displayName.toLowerCase().includes(normalizedQuery) ||
        ch.category.toLowerCase().includes(normalizedQuery) ||
        ch.title.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [directoryChannels, searchablePool, normalizedQuery]);

  const validHandleCandidate = useMemo(() => {
    if (!trimmedQuery) return null;
    const check = validateChannelLogin(trimmedQuery);
    return check.valid ? check.login : null;
  }, [trimmedQuery]);

  // Debounced live Twitch status lookup whenever the user types a Twitch username
  useEffect(() => {
    if (!validHandleCandidate) {
      setLookupChannel(null);
      setIsLookingUp(false);
      return;
    }

    const existing = searchablePool.find((ch) => ch.login === validHandleCandidate);
    if (existing) {
      setLookupChannel(existing);
      setIsLookingUp(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsLookingUp(true);
      try {
        const res = await fetch('/api/twitch/channels/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ logins: [validHandleCandidate] }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} checking Twitch channel status`);
        }
        const data = await readJsonResponse<{ channels?: StreamChannel[] }>(res);
        if (cancelled) return;
        const found = data && Array.isArray(data.channels) ? data.channels[0] : null;
        setLookupChannel(found ?? createCustomChannel(validHandleCandidate));
      } catch (error: unknown) {
        if (!cancelled) {
          logOperationError('search.lookupChannel', error, { login: validHandleCandidate });
          setLookupChannel(createCustomChannel(validHandleCandidate));
        }
      } finally {
        if (!cancelled) {
          setIsLookingUp(false);
        }
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [validHandleCandidate, searchablePool]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedQuery) {
      setInputError('Enter a Twitch channel name, game, or keyword to search.');
      return;
    }
    setInputError(null);

    if (lookupChannel) {
      onSelectChannel(lookupChannel);
      return;
    }
    if (validHandleCandidate) {
      const existing = searchablePool.find((c) => c.login === validHandleCandidate);
      onSelectChannel(existing ?? createCustomChannel(validHandleCandidate));
      return;
    }
    if (matchingChannels.length > 0) {
      onSelectChannel(matchingChannels[0]);
      return;
    }
    setInputError('No matching channels found. Try a Twitch username (letters, numbers, underscores).');
  };

  const directMatch =
    validHandleCandidate &&
    !matchingChannels.some((c) => c.login === validHandleCandidate)
      ? lookupChannel ?? createCustomChannel(validHandleCandidate)
      : null;

  return (
    <main className="px-6 lg:px-8 py-10 space-y-8" data-testid="search-view">
      {/* Header & Unified 10-Foot Search Form */}
      <div className="space-y-5 border-b border-white/10 pb-8">
        <div className="space-y-1.5">
          <h1 className="text-3xl font-semibold text-white">Search</h1>
          <p className="text-sm text-slate-400">
            Find live streams by channel, category, or title, or enter any Twitch username to watch, follow, or pin.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          data-tv-group="search-form"
          className="flex flex-col sm:flex-row sm:items-center gap-3 max-w-2xl"
        >
          <div className="flex items-center flex-1 rounded-xl bg-[#141923] border border-white/12 focus-within:border-[#7C5CFF] px-3.5 gap-2.5 min-w-0">
            <Search
              className="w-5 h-5 text-slate-400 pointer-events-none shrink-0"
              aria-hidden="true"
            />
            <label htmlFor="search-channels-input" className="sr-only">
              Search Twitch channels or categories
            </label>
            <input
              id="search-channels-input"
              data-testid="search-channels-input"
              data-tv-autofocus="true"
              data-tv-focus-key="search-query-input"
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (inputError) setInputError(null);
              }}
              placeholder="Search live channels, categories, or enter a Twitch username..."
              aria-invalid={Boolean(inputError)}
              className="tv-focusable flex-1 min-w-0 py-3.5 bg-transparent text-base text-white placeholder:text-slate-400 focus:outline-none rounded-md"
            />
            {query.length > 0 && (
              <button
                type="button"
                data-testid="search-clear-btn"
                data-tv-focus-fallback="search-query-input"
                onClick={() => {
                  setQuery('');
                  setInputError(null);
                }}
                aria-label="Clear search query"
                className="tv-focusable shrink-0 p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="submit"
            data-testid="search-submit-btn"
            className="tv-focusable inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white whitespace-nowrap shrink-0"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
            {validHandleCandidate ? 'Tune In' : 'Search'}
          </button>
        </form>

        {inputError && (
          <p role="alert" data-testid="search-error" className="text-sm text-rose-400">
            {inputError}
          </p>
        )}

        {pinLimitNotice && (
          <p role="status" className="text-sm text-amber-300">
            {pinLimitNotice}
          </p>
        )}
      </div>

      {/* Direct Twitch Username Lookup Card */}
      {directMatch && (
        <section aria-label="Direct Twitch channel match" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-white">Direct Twitch Channel</h2>
            {isLookingUp && (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Checking live status...
              </span>
            )}
          </div>

          <div
            data-testid="search-direct-channel-card"
            className="rounded-xl bg-[#141923] border border-[#7C5CFF]/35 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 rounded-full bg-[#7C5CFF]/20 border border-[#7C5CFF]/40 overflow-hidden flex items-center justify-center shrink-0">
                {directMatch.avatarUrl ? (
                  <img
                    src={directMatch.avatarUrl}
                    alt={directMatch.displayName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-base font-bold text-white uppercase">
                    {directMatch.displayName.slice(0, 1)}
                  </span>
                )}
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-lg font-semibold text-white truncate">
                    {directMatch.displayName}
                  </span>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      directMatch.isLive !== false ? 'text-rose-400' : 'text-slate-400'
                    }`}
                  >
                    {directMatch.isLive !== false ? 'LIVE' : 'OFFLINE'}
                  </span>
                  {directMatch.isLive !== false && directMatch.viewers > 0 && (
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      · {formatViewerCount(directMatch.viewers)} viewers
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-400 truncate">
                  {directMatch.title.toLowerCase().includes(`twitch.tv/${directMatch.login}`)
                    ? directMatch.title
                    : `${directMatch.title} · twitch.tv/${directMatch.login}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="search-direct-watch-btn"
                {...getHoldHandlers(directMatch)}
                className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                {directMatch.isLive !== false ? 'Watch' : 'Open Chat'}
              </button>

              <button
                type="button"
                data-testid="search-direct-follow-btn"
                onClick={() => onToggleFollow(directMatch)}
                className={`tv-focusable inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border text-sm font-medium whitespace-nowrap ${
                  isLoginInList(followedLogins, directMatch.login)
                    ? 'bg-[#7C5CFF]/20 border-[#7C5CFF]/50 text-[#E9D5FF]'
                    : 'bg-white/5 hover:bg-white/10 border-white/12 text-white'
                }`}
              >
                <Heart
                  className={`w-4 h-4 ${isLoginInList(followedLogins, directMatch.login) ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
                {isLoginInList(followedLogins, directMatch.login) ? 'Following' : 'Follow'}
              </button>

              <button
                type="button"
                data-testid="search-direct-pin-btn"
                onClick={() => onTogglePin(directMatch.login)}
                className={`tv-focusable inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border text-sm font-medium whitespace-nowrap ${
                  isLoginInList(pinnedLogins, directMatch.login)
                    ? 'bg-[#7C5CFF]/20 border-[#7C5CFF]/50 text-[#E9D5FF]'
                    : 'bg-white/5 hover:bg-white/10 border-white/12 text-white'
                }`}
              >
                {isLoginInList(pinnedLogins, directMatch.login) ? (
                  <PinOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Pin className="w-4 h-4" aria-hidden="true" />
                )}
                {isLoginInList(pinnedLogins, directMatch.login) ? 'Pinned' : 'Pin'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Matching Live Channels or Trending Directory */}
      <section aria-label="Search results" className="space-y-5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-xl font-semibold text-white">
            {trimmedQuery ? `Matching Channels (${matchingChannels.length})` : 'Popular Live Channels'}
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            {matchingChannels.length} {matchingChannels.length === 1 ? 'result' : 'results'}
          </span>
        </div>

        {matchingChannels.length === 0 ? (
          <div className="rounded-2xl bg-[#141923] border border-white/8 p-10 text-center space-y-3">
            <Tv className="w-9 h-9 text-slate-500 mx-auto" aria-hidden="true" />
            <p className="text-base font-medium text-white">
              No live directory matches for &ldquo;{trimmedQuery}&rdquo;
            </p>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              {directMatch
                ? 'Use the Direct Twitch Channel card above to watch, follow, or pin this channel directly.'
                : 'Try searching a different streamer handle, category, or exact Twitch username.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {matchingChannels.map((channel) => {
              const followed = isLoginInList(followedLogins, channel.login);
              const pinned = isLoginInList(pinnedLogins, channel.login);
              const isLive = channel.isLive !== false;
              const cardKey = `search-${channel.login}`;
              return (
                <article
                  key={channel.login}
                  data-search-login={channel.login}
                  onMouseEnter={() => {
                    if (isLive) setActivePreviewKey(cardKey);
                  }}
                  onMouseLeave={() =>
                    setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                  }
                  className="group flex flex-col rounded-xl bg-[#141923] border border-white/8 overflow-hidden"
                >
                  <button
                    type="button"
                    {...getHoldHandlers(channel)}
                    onFocus={() => {
                      if (isLive) setActivePreviewKey(cardKey);
                    }}
                    onBlur={() =>
                      setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                    }
                    aria-label={`Watch ${channel.displayName} (hold for channel info)`}
                    className="tv-focusable text-left flex-1 flex flex-col focus-visible:scale-[1.01]"
                  >
                    <div className="relative aspect-video w-full overflow-hidden bg-[#0B0E14]">
                      <LiveStreamPreview
                        channelLogin={channel.login}
                        displayName={channel.displayName}
                        thumbnail={channel.thumbnail}
                        enabled={videoPreview.enabled && isLive}
                        active={activePreviewKey === cardKey && isLive}
                        previewQuality={videoPreview.quality}
                        imgClassName={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 ${
                          isLive ? '' : 'opacity-45 grayscale'
                        }`}
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 to-transparent" />
                      <div className="pointer-events-none absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-xs font-mono tabular-nums text-slate-200">
                        <span className={isLive ? 'font-semibold text-rose-400' : 'text-slate-400'}>
                          {isLive ? 'LIVE' : 'OFFLINE'}
                        </span>
                        <span>
                          {isLive && channel.viewers > 0
                            ? `${formatViewerCount(channel.viewers)} viewers · ${channel.resolution}`
                            : channel.resolution}
                        </span>
                      </div>
                    </div>

                    <div className="p-5 flex-1 flex flex-col justify-between gap-2">
                      <h3 className="text-lg font-semibold text-white leading-snug line-clamp-2">
                        {channel.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-sm text-slate-400">
                        <span className="font-medium text-slate-200">{channel.displayName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{channel.category}</span>
                      </div>
                    </div>
                  </button>

                  <div className="px-5 py-3.5 border-t border-white/8 flex items-center justify-between gap-2">
                    <span className="text-xs font-mono tabular-nums text-slate-400 truncate">
                      @{channel.login}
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
