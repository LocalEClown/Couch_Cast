import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  Eye,
  EyeOff,
  Film,
  Heart,
  Loader2,
  Pause,
  Pin,
  PinOff,
  Play,
  Users,
  X,
} from 'lucide-react';
import type { ChannelDetailedInfo, ChannelVod, StreamChannel } from '../types/twitch';
import { formatViewerCount } from '../utils/bttvParser';
import { logOperationError } from '../utils/errorLogger';
import { readJsonResponse } from '../utils/safeJson';

interface ChannelInfoModalProps {
  channel: StreamChannel | null;
  isOpen: boolean;
  isFollowed: boolean;
  isPinned: boolean;
  isHidden?: boolean;
  onClose: () => void;
  onWatchLive: (channel: StreamChannel) => void;
  onWatchVod: (channel: StreamChannel, vod: ChannelVod) => void;
  onToggleFollow: (channel: StreamChannel) => void;
  onRequestUnfollow?: (channel: StreamChannel) => void;
  onTogglePin: (login: string) => void;
  onToggleHide?: (login: string) => void;
}

const HORIZONTAL_ROW_MAX_VODS = 5;

function formatRelativeDate(iso: string | null): string {
  if (!iso) return 'Recent broadcast';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Recent broadcast';
  const diffHours = Math.max(1, Math.round((Date.now() - ts) / (1000 * 60 * 60)));
  if (diffHours < 24) return `${diffHours}h ago`;
  const days = Math.round(diffHours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function ChannelInfoModal({
  channel,
  isOpen,
  isFollowed,
  isPinned,
  isHidden = false,
  onClose,
  onWatchLive,
  onWatchVod,
  onToggleFollow,
  onTogglePin,
  onToggleHide,
}: ChannelInfoModalProps) {
  const [info, setInfo] = useState<ChannelDetailedInfo | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'overview' | 'all-vods'>('overview');

  useEffect(() => {
    if (!isOpen || !channel) {
      setInfo(null);
      setIsLoading(false);
      setErrorMessage(null);
      setViewMode('overview');
      return;
    }

    setViewMode('overview');
    let cancelled = false;
    setIsLoading(true);
    setErrorMessage(null);

    const loadChannelInfo = async () => {
      try {
        const res = await fetch(
          `/api/twitch/channel/${encodeURIComponent(channel.login)}/info`
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching channel info`);
        }
        const data = await readJsonResponse<ChannelDetailedInfo>(res);
        if (cancelled) return;
        setInfo(data);
      } catch (error: unknown) {
        if (cancelled) return;
        logOperationError('channelInfoModal.fetch', error, { login: channel.login });
        setErrorMessage('Could not load recent VODs right now.');
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadChannelInfo();
    return () => {
      cancelled = true;
    };
  }, [isOpen, channel]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack') {
        if (viewMode === 'all-vods') {
          e.preventDefault();
          e.stopPropagation();
          setViewMode('overview');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, viewMode]);

  if (!isOpen || !channel) return null;

  const displayName = info?.displayName || channel.displayName;
  const avatarUrl = info?.avatarUrl || channel.avatarUrl;
  const isLive = info ? info.isLive : channel.isLive !== false;
  const viewers = info?.isLive ? info.viewers : channel.viewers;
  const streamTitle = (info?.streamTitle || channel.title || '').trim();
  const category = info?.category || channel.category || 'Twitch';
  const description = (
    info?.description ||
    `Watch ${displayName} live on CouchCast (${category}) or browse recent broadcasts below.`
  ).trim();
  const vods = info?.vods ?? [];
  const latestVod = vods[0] ?? null;
  const rowVods = vods.slice(0, HORIZONTAL_ROW_MAX_VODS);

  const previewThumbnail = isLive
    ? channel.thumbnail
    : latestVod?.thumbnailUrl || info?.bannerUrl || channel.thumbnail;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${displayName} channel info and VODs`}
      data-testid="channel-info-modal"
      data-view-mode={viewMode}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-[#101520] border border-white/15 shadow-[0_28px_80px_rgba(0,0,0,0.85)] overflow-hidden">
        {/* 1. Top Streamer Name Header Bar */}
        <div className="px-6 py-4 border-b border-white/10 bg-[#0C1018] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            {viewMode === 'all-vods' && (
              <button
                type="button"
                data-testid="channel-info-back-to-overview-btn"
                data-tv-autofocus="true"
                onClick={() => setViewMode('overview')}
                className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-semibold text-white shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Back
              </button>
            )}

            <div className="w-10 h-10 rounded-full border border-white/15 bg-[#1B2232] overflow-hidden flex items-center justify-center shrink-0">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-sm font-bold text-white uppercase">
                  {displayName.slice(0, 1)}
                </span>
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  data-testid="channel-info-streamer-name"
                  className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate"
                >
                  {displayName}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold uppercase tracking-wider ${
                    isLive
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35'
                      : 'bg-white/8 text-slate-300 border border-white/10'
                  }`}
                >
                  {isLive ? 'LIVE' : 'OFFLINE'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
                <span>@{channel.login}</span>
                {info && (info.followersCount ?? 0) > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3 h-3" aria-hidden="true" />
                      {formatViewerCount(info.followersCount ?? 0)} followers
                    </span>
                  </>
                )}
                {category && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#C4B5FD] font-sans font-medium">{category}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="channel-info-close-btn"
            onClick={onClose}
            aria-label="Close channel info"
            className="tv-focusable inline-flex items-center justify-center w-9 h-9 rounded-full bg-white/8 hover:bg-white/15 border border-white/15 text-white shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Modal Body: Either Channel Overview or Full VODs Page */}
        {viewMode === 'overview' ? (
          <div className="flex-1 min-h-0 overflow-y-auto tv-scroll px-6 py-5 space-y-5">
            {/* 2. Top Paused Preview of Live Stream (if live) or Latest VOD (if offline) */}
            <button
              type="button"
              data-testid="channel-info-paused-preview"
              onClick={() => {
                if (!isLive && latestVod) {
                  onWatchVod(channel, latestVod);
                } else {
                  onWatchLive(channel);
                }
              }}
              aria-label={
                isLive
                  ? `Paused preview of ${displayName} live stream — press to watch live`
                  : latestVod
                    ? `Paused preview of latest VOD ${latestVod.title} — press to play VOD`
                    : `Open ${displayName} stream`
              }
              className="tv-focusable group relative w-full aspect-video max-h-[270px] rounded-xl overflow-hidden bg-[#070A0F] border border-white/12 text-left block"
            >
              {previewThumbnail ? (
                <img
                  src={previewThumbnail}
                  alt={isLive ? `${displayName} live stream preview` : `${displayName} latest VOD preview`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-600">
                  <Film className="w-10 h-10" aria-hidden="true" />
                </div>
              )}

              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/45" />

              {/* Top-left Paused Preview Pill */}
              <div className="pointer-events-none absolute top-3 left-3.5 right-3.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/75 backdrop-blur-md border border-white/15 text-[11px] font-mono font-semibold text-slate-100">
                  <Pause className="w-3 h-3 text-[#C4B5FD]" aria-hidden="true" />
                  {isLive
                    ? 'PAUSED LIVE PREVIEW'
                    : latestVod
                      ? 'PAUSED LATEST VOD PREVIEW'
                      : 'CHANNEL PREVIEW'}
                </span>

                <span className="px-2.5 py-1 rounded-md bg-black/75 backdrop-blur-md border border-white/15 text-[11px] font-mono tabular-nums text-slate-200">
                  {isLive
                    ? `${formatViewerCount(viewers ?? 0)} viewers · ${channel.resolution}`
                    : latestVod
                      ? `${latestVod.duration ?? '0:00'} · ${formatRelativeDate(latestVod.publishedAt ?? null)}`
                      : channel.resolution}
                </span>
              </div>

              {/* Center Play/Resume Medallion */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-12 h-12 rounded-full bg-black/70 group-hover:bg-[#7C5CFF] border border-white/25 flex items-center justify-center text-white shadow-xl transition-colors">
                  <Play className="w-5 h-5 fill-current ml-0.5" aria-hidden="true" />
                </div>
              </div>

              {/* Bottom Paused Timeline Scrim */}
              <div className="pointer-events-none absolute inset-x-3.5 bottom-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-200 font-medium">
                  <span className="truncate">
                    {isLive
                      ? streamTitle || `${displayName} Live Broadcast`
                      : latestVod?.title || streamTitle || `${displayName} Broadcast`}
                  </span>
                  <span className="font-mono text-[11px] text-[#C4B5FD] shrink-0">
                    {isLive ? 'Press A to Watch Live' : latestVod ? 'Press A to Play VOD' : 'Press A to Open'}
                  </span>
                </div>
                <div className="h-1 w-full rounded-full bg-white/20 overflow-hidden">
                  <div className="h-full w-1/3 rounded-full bg-[#7C5CFF]" />
                </div>
              </div>
            </button>

            {/* 3. Description Under the VOD / Stream Preview */}
            <div
              data-testid="channel-info-description"
              className="rounded-xl bg-[#141A26] border border-white/8 px-4 py-3.5 space-y-1.5"
            >
              {streamTitle && (
                <h3 className="text-sm font-semibold text-white leading-snug">{streamTitle}</h3>
              )}
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed line-clamp-2">
                {description}
              </p>
            </div>

            {/* 4. Action Buttons Row (Watch / Pin / Follow / Hide in Browse) */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-testid="channel-info-watch-live-btn"
                data-tv-autofocus="true"
                onClick={() => onWatchLive(channel)}
                className="tv-focusable inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6B4AF0] text-sm font-semibold text-white shadow-sm transition-colors"
              >
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                {isLive ? 'Watch Live' : 'Open Live Channel'}
              </button>

              <button
                type="button"
                data-testid="channel-info-pin-btn"
                onClick={() => onTogglePin(channel.login)}
                className={`tv-focusable inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                  isPinned
                    ? 'bg-[#7C5CFF]/20 border-[#7C5CFF]/55 text-[#E9D5FF]'
                    : 'bg-white/[0.06] hover:bg-white/12 border-white/12 text-white'
                }`}
              >
                {isPinned ? (
                  <PinOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Pin className="w-4 h-4" aria-hidden="true" />
                )}
                {isPinned ? 'Pinned' : 'Pin to Sidebar'}
              </button>

              <button
                type="button"
                data-testid="channel-info-follow-btn"
                onClick={() => onToggleFollow(channel)}
                className={`tv-focusable inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                  isFollowed
                    ? 'bg-[#7C5CFF]/20 border-[#7C5CFF]/55 text-[#E9D5FF]'
                    : 'bg-white/[0.06] hover:bg-white/12 border-white/12 text-white'
                }`}
              >
                <Heart
                  className={`w-4 h-4 ${isFollowed ? 'fill-current text-[#A78BFA]' : ''}`}
                  aria-hidden="true"
                />
                {isFollowed ? 'Following' : 'Follow'}
              </button>

              {onToggleHide && (
                <button
                  type="button"
                  data-testid="channel-info-hide-btn"
                  onClick={() => onToggleHide(channel.login)}
                  className={`tv-focusable inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                    isHidden
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-white/[0.06] hover:bg-white/12 border-white/12 text-slate-200 hover:text-white'
                  }`}
                >
                  {isHidden ? (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  )}
                  {isHidden ? 'Hidden in Browse' : 'Hide in Browse'}
                </button>
              )}
            </div>

            {/* 5. Single Horizontal Row of VODs (up to 5 VODs left-to-right + "Open All VODs" Arrow Card) */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Film className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-white">Recent Broadcasts (VODs)</h3>
                </div>
                {vods.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setViewMode('all-vods')}
                    className="tv-focusable inline-flex items-center gap-1 text-xs font-medium text-[#C4B5FD] hover:text-white rounded px-2 py-0.5"
                  >
                    <span>Open all VODs ({vods.length})</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {isLoading ? (
                <div className="rounded-xl bg-[#141A26] border border-white/8 p-6 flex items-center justify-center gap-2.5 text-xs text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin text-[#A78BFA]" aria-hidden="true" />
                  <span>Loading recent broadcasts...</span>
                </div>
              ) : errorMessage ? (
                <div className="rounded-xl bg-[#141A26] border border-white/8 p-4 text-xs text-amber-300">
                  {errorMessage}
                </div>
              ) : vods.length === 0 ? (
                <div className="rounded-xl bg-[#141A26] border border-white/8 p-6 text-center text-xs text-slate-400">
                  No past broadcasts (VODs) published for @{channel.login}.
                </div>
              ) : (
                <div
                  data-testid="channel-info-vod-row"
                  className="-mx-2.5 px-2.5 py-2 flex items-stretch gap-3 overflow-x-auto tv-scroll"
                >
                  {rowVods.map((vod: ChannelVod) => (
                    <button
                      key={vod.id}
                      type="button"
                      data-testid={`channel-vod-card-${vod.id}`}
                      onClick={() => onWatchVod(channel, vod)}
                      className="tv-focusable group w-[178px] sm:w-[192px] shrink-0 text-left rounded-xl bg-[#141A26] border border-white/8 hover:border-[#7C5CFF]/60 overflow-hidden flex flex-col transition-colors"
                    >
                      <div className="relative aspect-video w-full bg-[#070A0F] overflow-hidden">
                        {vod.thumbnailUrl ? (
                          <img
                            src={vod.thumbnailUrl}
                            alt={vod.title}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-600">
                            <Film className="w-6 h-6" aria-hidden="true" />
                          </div>
                        )}
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                        <span className="pointer-events-none absolute bottom-1.5 left-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono tabular-nums text-slate-100">
                          <Clock className="w-2.5 h-2.5" aria-hidden="true" />
                          {vod.duration}
                        </span>
                      </div>

                      <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                        <h4 className="text-xs font-semibold text-white leading-snug line-clamp-2 group-hover:text-[#C4B5FD]">
                          {vod.title}
                        </h4>
                        <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-400">
                          <span className="truncate">{formatRelativeDate(vod.publishedAt)}</span>
                          <span>{formatViewerCount(vod.viewCount)}v</span>
                        </div>
                      </div>
                    </button>
                  ))}

                  {/* Arrow Card at End of Horizontal Row: "Open All VODs" */}
                  <button
                    type="button"
                    data-testid="channel-info-open-all-vods-btn"
                    onClick={() => setViewMode('all-vods')}
                    className="tv-focusable group w-[156px] sm:w-[168px] shrink-0 rounded-xl bg-[#171E2E] hover:bg-[#7C5CFF]/20 border border-[#7C5CFF]/40 hover:border-[#7C5CFF] p-4 flex flex-col items-center justify-center text-center gap-2.5 transition-colors"
                  >
                    <div className="w-11 h-11 rounded-full bg-[#7C5CFF]/25 group-hover:bg-[#7C5CFF] border border-[#7C5CFF]/50 flex items-center justify-center text-white transition-colors">
                      <ArrowRight className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-0.5">
                      <span className="block text-xs font-semibold text-white">Open All VODs</span>
                      <span className="block text-[11px] font-mono text-[#C4B5FD]">
                        {vods.length} {vods.length === 1 ? 'broadcast' : 'broadcasts'}
                      </span>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Full VODs Page View */
          <div
            data-testid="channel-info-all-vods-page"
            className="flex-1 min-h-0 overflow-y-auto tv-scroll px-6 py-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  All Broadcasts · {displayName}
                </h3>
                <p className="text-xs text-slate-400">
                  Select any past broadcast below to start full-screen VOD playback.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {vods.length} {vods.length === 1 ? 'VOD' : 'VODs'}
              </span>
            </div>

            {vods.length === 0 ? (
              <div className="rounded-xl bg-[#141A26] border border-white/8 p-8 text-center text-sm text-slate-400">
                No past broadcasts available for @{channel.login}.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {vods.map((vod: ChannelVod) => (
                  <button
                    key={`all-${vod.id}`}
                    type="button"
                    data-testid={`channel-all-vod-card-${vod.id}`}
                    onClick={() => onWatchVod(channel, vod)}
                    className="tv-focusable group text-left rounded-xl bg-[#141A26] border border-white/8 hover:border-[#7C5CFF]/60 overflow-hidden flex flex-col transition-colors"
                  >
                    <div className="relative aspect-video w-full bg-[#070A0F] overflow-hidden">
                      {vod.thumbnailUrl ? (
                        <img
                          src={vod.thumbnailUrl}
                          alt={vod.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600">
                          <Film className="w-7 h-7" aria-hidden="true" />
                        </div>
                      )}
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                      <div className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-100">
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/75">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {vod.duration}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-black/75">
                          {formatViewerCount(vod.viewCount)} views
                        </span>
                      </div>
                    </div>

                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                      <h4 className="text-sm font-semibold text-white leading-snug line-clamp-2 group-hover:text-[#C4B5FD] transition-colors">
                        {vod.title}
                      </h4>
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                        <span className="truncate">{vod.gameName || category}</span>
                        <span className="font-mono text-[11px] shrink-0">
                          {formatRelativeDate(vod.publishedAt)}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
