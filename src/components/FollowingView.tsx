import { useState } from 'react';
import { Compass, Heart, Pin, Plus } from 'lucide-react';
import type { StreamChannel, VideoPreviewSettings } from '../types/twitch';
import { formatViewerCount, validateChannelLogin } from '../utils/bttvParser';
import { isLoginInList } from '../utils/followState';
import { useChannelHold } from '../hooks/useChannelHold';
import { LiveStreamPreview } from './LiveStreamPreview';

interface FollowingViewProps {
  followedChannels: StreamChannel[];
  pinnedLogins: string[];
  pinLimitNotice: string | null;
  signedInUser?: string | null;
  videoPreview: VideoPreviewSettings;
  isSyncing?: boolean;
  isOAuthSynced?: boolean;
  onRefreshFollowed?: () => void;
  onSelectChannel: (channel: StreamChannel) => void;
  onInspectChannel?: (channel: StreamChannel) => void;
  onToggleFollow?: (channel: StreamChannel) => void;
  onRequestUnfollow?: (channel: StreamChannel) => void;
  onUnfollow?: (channelOrLogin: any) => void;
  onTogglePin: (login: string) => void;
  onAddFollowByLogin?: (login: string) => void;
  onNavigateBrowse?: () => void;
  onGoBrowse?: () => void;
  onGoSearch?: () => void;
}

export function FollowingView({
  followedChannels,
  pinnedLogins,
  pinLimitNotice,
  signedInUser,
  videoPreview,
  onSelectChannel,
  onInspectChannel,
  onAddFollowByLogin,
  onNavigateBrowse,
}: FollowingViewProps) {
  const [channelInput, setChannelInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [activePreviewKey, setActivePreviewKey] = useState<string | null>(null);
  const { getHoldHandlers } = useChannelHold(onSelectChannel, onInspectChannel);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const result = validateChannelLogin(channelInput);
    if (!result.valid) {
      setInputError(result.error ?? 'Invalid channel name');
      return;
    }
    setInputError(null);
    setChannelInput('');
    onAddFollowByLogin?.(result.login);
  };

  return (
    <main className="px-6 lg:px-8 py-8 space-y-8">
      {/* Header + Add Twitch Channel Form */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-white/10 pb-8">
        <div className="space-y-1.5">
          <h1 className="text-3xl font-semibold text-white">Followed Channels</h1>
          <p className="text-sm text-slate-400">
            {signedInUser
              ? `Saved to ${signedInUser} on this device (${followedChannels.length} followed). Press A on any card to watch, or hold A for Pin, Unfollow, and VODs.`
              : `Your followed Twitch channels (${followedChannels.length}). Press A on any card to watch, or hold A for Pin, Unfollow, and VODs.`}
          </p>
        </div>

        <form
          onSubmit={handleAddSubmit}
          noValidate
          className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto"
        >
          <div className="flex-1 sm:w-72">
            <label htmlFor="follow-channel-input" className="sr-only">
              Follow Twitch channel by username
            </label>
            <input
              id="follow-channel-input"
              type="text"
              value={channelInput}
              onChange={(e) => {
                setChannelInput(e.target.value);
                if (inputError) setInputError(null);
              }}
              placeholder="Follow by Twitch username..."
              aria-invalid={Boolean(inputError)}
              className="tv-focusable w-full px-3.5 py-2.5 rounded-lg bg-[#141923] border border-white/12 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-[#7C5CFF]"
            />
          </div>
          <button
            type="submit"
            className="tv-focusable inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Follow Channel
          </button>
        </form>
      </div>

      {inputError && (
        <p role="alert" className="text-sm text-rose-400 -mt-4">
          {inputError}
        </p>
      )}

      {pinLimitNotice && (
        <p role="status" className="text-sm text-amber-300 -mt-4">
          {pinLimitNotice}
        </p>
      )}

      {followedChannels.length === 0 ? (
        <div className="rounded-2xl bg-[#141923] border border-white/8 p-12 text-center max-w-xl mx-auto space-y-5">
          <div className="w-12 h-12 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-slate-300">
            <Heart className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-semibold text-white">No followed channels yet</h2>
            <p className="text-sm text-slate-400">
              Enter any Twitch username above or browse live channels to build your personal TV guide.
            </p>
          </div>
          <button
            type="button"
            data-tv-autofocus="true"
            onClick={onNavigateBrowse}
            className="tv-focusable inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white"
          >
            <Compass className="w-4 h-4" aria-hidden="true" />
            Explore Live Channels
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {followedChannels.map((channel, index) => {
            const isPinned = isLoginInList(pinnedLogins, channel.login);
            const isLive = channel.isLive !== false;
            const cardKey = `follow-${channel.login}`;
            return (
              <button
                key={channel.login}
                type="button"
                data-testid={`followed-card-${channel.login}`}
                data-followed-login={channel.login}
                data-tv-autofocus={index === 0 ? 'true' : undefined}
                {...getHoldHandlers(channel)}
                onMouseEnter={() => {
                  if (isLive) setActivePreviewKey(cardKey);
                }}
                onMouseLeave={() =>
                  setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                }
                onFocus={() => {
                  if (isLive) setActivePreviewKey(cardKey);
                }}
                onBlur={() =>
                  setActivePreviewKey((curr) => (curr === cardKey ? null : curr))
                }
                aria-label={`${isLive ? 'Watch' : 'Open'} ${channel.displayName}: ${channel.title} (press A to open, hold A for options)`}
                className="tv-focusable group text-left flex flex-col rounded-xl bg-[#141923] border border-white/8 hover:border-white/20 focus-visible:border-[#7C5CFF] overflow-hidden transition-transform duration-200 focus-visible:scale-[1.015]"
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
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/85 to-transparent" />

                  <div className="pointer-events-none absolute top-2.5 right-2.5 flex items-center gap-1.5">
                    {isPinned && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-sm border border-[#7C5CFF]/50 text-[10px] font-medium text-[#C4B5FD]">
                        <Pin className="w-2.5 h-2.5" aria-hidden="true" />
                        Pinned
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-sm border border-[#7C5CFF]/50 text-[10px] font-medium text-[#C4B5FD]">
                      <Heart className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                      Following
                    </span>
                  </div>

                  <div className="pointer-events-none absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-xs font-mono tabular-nums text-slate-200">
                    <span
                      className={
                        isLive
                          ? 'inline-flex items-center gap-1.5 font-semibold text-rose-400'
                          : 'text-slate-400'
                      }
                    >
                      {isLive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />
                      )}
                      {isLive ? 'LIVE' : 'OFFLINE'}
                    </span>
                    <span>
                      {isLive && channel.viewers > 0
                        ? `${formatViewerCount(channel.viewers)} viewers · ${channel.resolution}`
                        : channel.resolution}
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
      )}
    </main>
  );
}
