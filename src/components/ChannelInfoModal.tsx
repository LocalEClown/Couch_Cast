import { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Film,
  Heart,
  Loader2,
  Pin,
  PinOff,
  Play,
  Users,
  X,
} from 'lucide-react';
import type { ChannelVod, StreamChannel } from '../types/twitch';
import { formatViewerCount } from '../utils/bttvParser';
import { logOperationError } from '../utils/errorLogger';

interface ChannelInfoResponse {
  login: string;
  displayName: string;
  description: string;
  avatarUrl?: string;
  followersCount: number;
  isLive: boolean;
  streamTitle?: string;
  category?: string;
  viewers?: number;
  thumbnail?: string;
  vods: ChannelVod[];
}

interface ChannelInfoModalProps {
  channel: StreamChannel | null;
  isOpen: boolean;
  isFollowed: boolean;
  isPinned: boolean;
  isHidden: boolean;
  onClose: () => void;
  onWatchLive: (channel: StreamChannel) => void;
  onWatchVod: (channel: StreamChannel, vod: ChannelVod) => void;
  onTogglePin: (login: string) => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onRequestUnfollow: (channel: StreamChannel) => void;
  onToggleHide: (login: string) => void;
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function ChannelInfoModal({
  channel,
  isOpen,
  isFollowed,
  isPinned,
  isHidden,
  onClose,
  onWatchLive,
  onWatchVod,
  onTogglePin,
  onToggleFollow,
  onRequestUnfollow,
  onToggleHide,
}: ChannelInfoModalProps) {
  const watchBtnRef = useRef<HTMLButtonElement>(null);
  const [info, setInfo] = useState<ChannelInfoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !channel) {
      setInfo(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const focusTimer = window.setTimeout(() => {
      watchBtnRef.current?.focus({ preventScroll: true });
    }, 30);

    (async () => {
      try {
        const res = await fetch(
          `/api/twitch/channel/${encodeURIComponent(channel.login)}/info`,
          { cache: 'no-store' }
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading channel details`);
        }
        const data = (await res.json()) as ChannelInfoResponse;
        if (!cancelled) {
          setInfo(data);
        }
      } catch (err: unknown) {
        logOperationError('channelInfo.fetch', err, { login: channel.login });
        if (!cancelled) {
          setError('Could not load VOD archive right now.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(focusTimer);
    };
  }, [isOpen, channel]);

  if (!isOpen || !channel) return null;

  const displayTitle = info?.streamTitle || channel.title;
  const displayName = info?.displayName || channel.displayName;
  const avatarUrl = info?.avatarUrl || channel.avatarUrl;
  const isLive = info ? info.isLive : channel.isLive !== false;
  const viewers = info?.viewers ?? channel.viewers;
  const category = info?.category || channel.category;
  const vods = info?.vods ?? [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="channel-info-title"
      data-testid="channel-info-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 lg:p-8"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[#111620] border border-white/15 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-6 border-b border-white/10 flex items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-14 h-14 rounded-full bg-[#7C5CFF]/25 border border-white/15 overflow-hidden flex items-center justify-center shrink-0">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-xl font-bold text-white uppercase">
                  {displayName.slice(0, 1)}
                </span>
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 id="channel-info-title" className="text-xl font-semibold text-white truncate">
                  {displayName}
                </h2>
                <span className="text-xs font-mono text-slate-400">@{channel.login}</span>
                <span
                  className={`text-xs font-mono font-semibold ${
                    isLive ? 'text-rose-400' : 'text-slate-400'
                  }`}
                >
                  {isLive ? 'LIVE' : 'OFFLINE'}
                </span>
                {isLive && viewers > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-300">
                    · {formatViewerCount(viewers)} viewers
                  </span>
                )}
              </div>

              <p className="text-sm text-slate-200 line-clamp-2">{displayTitle}</p>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <span>{category}</span>
                {info && info.followersCount > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    {formatViewerCount(info.followersCount)} followers
                  </span>
                )}
              </div>

              {info?.description && (
                <p className="text-xs text-slate-400 line-clamp-2 pt-0.5">{info.description}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            data-testid="channel-info-close-btn"
            onClick={onClose}
            aria-label="Close channel info"
            className="tv-focusable p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Action Controls */}
        <div className="px-6 py-4 bg-[#0D1119] border-b border-white/10 flex flex-wrap items-center gap-2.5">
          <button
            ref={watchBtnRef}
            type="button"
            data-testid="channel-info-watch-btn"
            data-tv-autofocus="true"
            onClick={() => {
              onWatchLive(channel);
              onClose();
            }}
            className="tv-focusable inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-semibold text-white whitespace-nowrap"
          >
            <Play className="w-4 h-4 fill-current" aria-hidden="true" />
            {isLive ? 'Watch Live' : 'Open Channel'}
          </button>

          <button
            type="button"
            data-testid="channel-info-pin-btn"
            onClick={() => onTogglePin(channel.login)}
            className={`tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium whitespace-nowrap ${
              isPinned
                ? 'bg-[#7C5CFF]/20 border-[#7C5CFF]/50 text-[#E9D5FF]'
                : 'bg-white/8 hover:bg-white/14 border-white/12 text-white'
            }`}
          >
            {isPinned ? (
              <PinOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Pin className="w-4 h-4" aria-hidden="true" />
            )}
            {isPinned ? 'Unpin' : 'Pin'}
          </button>

          <button
            type="button"
            data-testid="channel-info-follow-btn"
            onClick={() => {
              if (isFollowed) {
                onRequestUnfollow(channel);
              } else {
                onToggleFollow(channel);
              }
            }}
            className={`tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium whitespace-nowrap ${
              isFollowed
                ? 'bg-[#7C5CFF]/20 border-[#7C5CFF]/55 text-[#E9D5FF]'
                : 'bg-white/8 hover:bg-white/14 border-white/12 text-white'
            }`}
          >
            <Heart
              className={`w-4 h-4 ${isFollowed ? 'fill-[#7C5CFF] text-[#7C5CFF]' : 'fill-none'}`}
              aria-hidden="true"
            />
            {isFollowed ? 'Unfollow' : 'Follow'}
          </button>

          <button
            type="button"
            data-testid="channel-info-hide-btn"
            onClick={() => onToggleHide(channel.login)}
            className={`tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium whitespace-nowrap ${
              isHidden
                ? 'bg-amber-500/20 border-amber-500/45 text-amber-200'
                : 'bg-white/8 hover:bg-white/14 border-white/12 text-slate-200'
            }`}
          >
            {isHidden ? (
              <Eye className="w-4 h-4" aria-hidden="true" />
            ) : (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            )}
            {isHidden ? 'Unhide in Browse' : 'Hide in Browse'}
          </button>
        </div>

        {/* VODs List */}
        <div className="p-6 overflow-y-auto tv-scroll space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                Recent VODs
              </h3>
            </div>
            {vods.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {vods.length} {vods.length === 1 ? 'recording' : 'recordings'}
              </span>
            )}
          </div>

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2.5 text-sm text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-[#7C5CFF]" aria-hidden="true" />
              Loading channel VODs...
            </div>
          ) : error ? (
            <p className="text-sm text-slate-400 py-4">{error}</p>
          ) : vods.length === 0 ? (
            <p className="text-sm text-slate-400 py-4">
              No archived VOD recordings available for {displayName}.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {vods.map((vod) => (
                <button
                  key={vod.id}
                  type="button"
                  data-testid={`watch-vod-btn-${vod.id}`}
                  onClick={() => {
                    onWatchVod(channel, vod);
                    onClose();
                  }}
                  className="tv-focusable group flex gap-3 p-3 rounded-xl bg-[#0B0E14] hover:bg-white/[0.06] border border-white/10 text-left"
                >
                  <div className="relative w-36 aspect-video rounded-lg overflow-hidden bg-black shrink-0">
                    <img
                      src={vod.thumbnailUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                    <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-mono tabular-nums text-white">
                      {formatDuration(vod.lengthSeconds)}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col justify-between py-0.5">
                    <span className="text-sm font-medium text-white line-clamp-2 leading-snug">
                      {vod.title}
                    </span>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 pt-1">
                      <span className="truncate">{vod.gameName}</span>
                      <span className="shrink-0 tabular-nums">
                        {formatViewerCount(vod.viewCount)} views
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
