import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ArrowLeft, Loader2, RefreshCw, Tv, Volume2 } from 'lucide-react';
import type { VideoQuality } from '../types/twitch';
import { resolveLocalHlsManifestUrls, selectHlsLevelForQuality } from '../utils/bttvParser';
import { logOperationError } from '../utils/errorLogger';

interface HlsVideoPlayerProps {
  channelLogin: string;
  displayName: string;
  poster: string;
  quality: VideoQuality;
  vodId?: string | null;
  vodTitle?: string | null;
  isPlaying: boolean;
  isMuted: boolean;
  volume: number;
  showOsd?: boolean;
  streamOffsetPercent?: number;
  liveSyncNonce?: number;
  compact?: boolean;
  onLiveSyncStateChange?: (syncing: boolean) => void;
  onMuteChange: (muted: boolean) => void;
  onPlaybackChange: (playing: boolean) => void;
  onBack: () => void;
  onResolutionDetected?: (label: string) => void;
}

type HlsStatus = 'loading' | 'playing' | 'offline' | 'error';

export function HlsVideoPlayer({
  channelLogin,
  displayName,
  poster,
  quality,
  vodId = null,
  vodTitle = null,
  isPlaying,
  isMuted,
  volume,
  showOsd = true,
  streamOffsetPercent = 0,
  liveSyncNonce = 0,
  compact = false,
  onLiveSyncStateChange,
  onMuteChange,
  onPlaybackChange,
  onBack,
  onResolutionDetected,
}: HlsVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [status, setStatus] = useState<HlsStatus>('loading');
  const [statusMessage, setStatusMessage] = useState<string>('Connecting to Twitch 1080p60 HLS...');
  const [autoplayMutedNotice, setAutoplayMutedNotice] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const callbacksRef = useRef({
    onMuteChange,
    onPlaybackChange,
    onResolutionDetected,
    onLiveSyncStateChange,
  });
  callbacksRef.current = {
    onMuteChange,
    onPlaybackChange,
    onResolutionDetected,
    onLiveSyncStateChange,
  };

  useEffect(() => {
    let cancelled = false;
    const video = videoRef.current;
    if (!video) return;

    const fetchController = new AbortController();
    const isBenignAbort = (err: unknown): boolean =>
      cancelled || (err instanceof DOMException && err.name === 'AbortError');

    setStatus('loading');
    setStatusMessage(
      vodId
        ? `Loading VOD: ${vodTitle || `#${vodId}`}...`
        : liveSyncNonce > 0
          ? `Syncing #${channelLogin} to lowest-latency live edge...`
          : `Connecting to #${channelLogin} live HLS...`
    );
    setAutoplayMutedNotice(false);
    if (liveSyncNonce > 0) {
      callbacksRef.current.onLiveSyncStateChange?.(true);
    }

    const hlsUrl = vodId
      ? `/api/twitch/vod/${encodeURIComponent(vodId)}.m3u8?t=${Date.now()}`
      : `/api/twitch/hls/${encodeURIComponent(channelLogin)}.m3u8?t=${Date.now()}&low_latency=1`;

    const cleanupHls = () => {
      try {
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
      } catch (error: unknown) {
        logOperationError('hls.destroy', error, { channelLogin });
      }
    };

    const startPlayback = async () => {
      if (cancelled) return;
      try {
        video.volume = Math.max(0, Math.min(1, volumeRef.current / 100));
        video.muted = mutedRef.current;
        await video.play();
        if (!cancelled) {
          setStatus('playing');
          callbacksRef.current.onLiveSyncStateChange?.(false);
          callbacksRef.current.onPlaybackChange(true);
        }
      } catch (err: unknown) {
        if (isBenignAbort(err)) {
          return;
        }
        // Browser autoplay policy blocked unmuted playback: retry muted so video plays immediately
        try {
          if (cancelled) return;
          video.muted = true;
          await video.play();
          if (!cancelled) {
            setStatus('playing');
            setAutoplayMutedNotice(true);
            callbacksRef.current.onLiveSyncStateChange?.(false);
            callbacksRef.current.onMuteChange(true);
            callbacksRef.current.onPlaybackChange(true);
          }
        } catch (retryErr: unknown) {
          if (isBenignAbort(retryErr)) {
            return;
          }
          logOperationError('hls.autoplay', retryErr, { channelLogin, initialError: String(err) });
          if (!cancelled) {
            setStatus('playing');
            callbacksRef.current.onLiveSyncStateChange?.(false);
            callbacksRef.current.onPlaybackChange(false);
          }
        }
      }
    };

    (async () => {
      try {
        // Pre-flight check so offline channels (404) display a clean TV state without HLS error spam
        const probe = await fetch(hlsUrl, {
          cache: 'no-store',
          signal: fetchController.signal,
        });
        if (cancelled) return;

        if (probe.status === 404) {
          setStatus('offline');
          setStatusMessage(`#${channelLogin} is currently offline on Twitch.`);
          callbacksRef.current.onLiveSyncStateChange?.(false);
          return;
        }
        if (!probe.ok) {
          throw new Error(`HLS proxy returned HTTP ${probe.status}`);
        }

        const rawManifest = await probe.text();
        if (cancelled) return;
        if (!rawManifest.includes('#EXTM3U')) {
          setStatus('offline');
          setStatusMessage(`#${channelLogin} did not return a live stream manifest.`);
          callbacksRef.current.onLiveSyncStateChange?.(false);
          return;
        }

        const manifestText = resolveLocalHlsManifestUrls(rawManifest, window.location.origin);

        // Convert the fetched master playlist into a same-origin Blob URL so we don't hit Twitch GQL twice
        const manifestBlob = new Blob([manifestText], {
          type: 'application/vnd.apple.mpegurl',
        });
        const blobUrl = URL.createObjectURL(manifestBlob);

        if (Hls.isSupported()) {
          const hls = new Hls(
            vodId
              ? {
                  enableWorker: true,
                  lowLatencyMode: false,
                  backBufferLength: 30,
                  maxBufferLength: 30,
                  maxMaxBufferLength: 60,
                }
              : {
                  enableWorker: true,
                  lowLatencyMode: true,
                  backBufferLength: 10,
                  maxBufferLength: 8,
                  maxMaxBufferLength: 16,
                  liveSyncDurationCount: 1.5,
                  liveMaxLatencyDurationCount: 3,
                  maxLiveSyncPlaybackRate: 1.5,
                  highBufferWatchdogPeriod: 1,
                }
          );
          hlsRef.current = hls;

          let recoveryAttempts = 0;

          hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
            if (cancelled) return;
            try {
              const targetIdx = selectHlsLevelForQuality(data.levels, qualityRef.current);
              hls.currentLevel = targetIdx;
              const chosen = targetIdx >= 0 ? data.levels[targetIdx] : data.levels[data.levels.length - 1];
              if (chosen?.height) {
                const fps = chosen.frameRate ? Math.round(chosen.frameRate) : 60;
                callbacksRef.current.onResolutionDetected?.(`${chosen.height}p${fps}`);
              }
            } catch (error: unknown) {
              logOperationError('hls.selectLevel', error, { channelLogin });
            }
            void startPlayback();
          });

          hls.once(Hls.Events.FRAG_BUFFERED, () => {
            if (cancelled || vodId) return;
            try {
              const livePos = hls.liveSyncPosition;
              if (
                typeof livePos === 'number' &&
                Number.isFinite(livePos) &&
                livePos > 0 &&
                Math.abs(video.currentTime - livePos) > 1.2
              ) {
                video.currentTime = livePos;
              }
            } catch {
              // ignore seek errors before metadata ready
            }
          });

          hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
            if (cancelled) return;
            try {
              const lvl = hls.levels[data.level];
              if (lvl?.height) {
                const fps = lvl.frameRate ? Math.round(lvl.frameRate) : 60;
                callbacksRef.current.onResolutionDetected?.(`${lvl.height}p${fps}`);
              }
            } catch (error: unknown) {
              logOperationError('hls.levelSwitched', error, { channelLogin });
            }
          });

          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (cancelled) return;
            if (!data.fatal) return;

            if (recoveryAttempts < 2) {
              recoveryAttempts += 1;
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                hls.startLoad();
                return;
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
                return;
              }
            }

            logOperationError('hls.fatalError', new Error(`${data.type}: ${data.details}`), {
              channelLogin,
              type: data.type,
              details: data.details,
            });
            setStatus('error');
            setStatusMessage('Live HLS video stream interrupted. Try reloading or switching channels.');
          });

          hls.loadSource(blobUrl);
          hls.attachMedia(video);

          // Revoke blob URL once manifest is loaded
          hls.once(Hls.Events.MANIFEST_LOADED, () => {
            try {
              URL.revokeObjectURL(blobUrl);
            } catch {
              // ignore revoke error
            }
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = hlsUrl;
          void startPlayback();
        } else {
          setStatus('error');
          setStatusMessage('This browser does not support HLS video playback.');
        }
      } catch (error: unknown) {
        if (isBenignAbort(error)) return;
        logOperationError('hls.loadChannel', error, { channelLogin });
        if (!cancelled) {
          setStatus('error');
          setStatusMessage('Unable to connect to live Twitch HLS stream.');
          callbacksRef.current.onLiveSyncStateChange?.(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      fetchController.abort();
      cleanupHls();
      callbacksRef.current.onLiveSyncStateChange?.(false);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore video cleanup errors
      }
    };
  }, [channelLogin, vodId, reloadNonce, liveSyncNonce]);

  // Sync quality preference with active HLS levels
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || hls.levels.length === 0) return;
    try {
      hls.currentLevel = selectHlsLevelForQuality(hls.levels, quality);
    } catch (error: unknown) {
      logOperationError('hls.changeQuality', error, { quality });
    }
  }, [quality]);

  // Sync play/pause
  useEffect(() => {
    let cancelled = false;
    const video = videoRef.current;
    if (!video || status !== 'playing') return;
    try {
      if (isPlaying && video.paused) {
        void video.play().catch((err: unknown) => {
          if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
            return;
          }
          logOperationError('hls.resumePlay', err, { channelLogin });
        });
      } else if (!isPlaying && !video.paused) {
        video.pause();
      }
    } catch (error: unknown) {
      logOperationError('hls.syncPlayback', error, { channelLogin });
    }
    return () => {
      cancelled = true;
    };
  }, [isPlaying, status, channelLogin]);

  // Sync mute & volume
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    try {
      video.muted = isMuted;
      video.volume = Math.max(0, Math.min(1, volume / 100));
      if (!isMuted) {
        setAutoplayMutedNotice(false);
      }
    } catch (error: unknown) {
      logOperationError('hls.syncAudio', error, { channelLogin });
    }
  }, [isMuted, volume, channelLogin]);

  return (
    <div
      data-testid="hls-video-container"
      data-hls-status={status}
      className="relative z-0 w-full h-full bg-black overflow-hidden"
    >
      <video
        ref={videoRef}
        poster={poster}
        playsInline
        data-testid="hls-video-element"
        className="w-full h-full object-contain bg-black transition-transform duration-150"
        style={
          streamOffsetPercent !== 0
            ? { transform: `translateX(${streamOffsetPercent}%)` }
            : undefined
        }
      />

      {/* Measured contrast scrims for 10-foot OSD legibility */}
      {!compact && (
        <>
          <div
            className={`pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/80 via-black/35 to-transparent transition-opacity duration-300 ${
              showOsd ? 'opacity-100' : 'opacity-0'
            }`}
          />
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-black/90 via-black/45 to-transparent transition-opacity duration-300 ${
              showOsd ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </>
      )}

      {/* Autoplay-muted helper button */}
      {!compact && status === 'playing' && autoplayMutedNotice && isMuted && (
        <div className="absolute top-24 left-6 z-20">
          <button
            type="button"
            onClick={() => {
              setAutoplayMutedNotice(false);
              onMuteChange(false);
            }}
            className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#7C5CFF] hover:bg-[#6D4AEF] text-white text-sm font-semibold shadow-lg"
          >
            <Volume2 className="w-4 h-4" aria-hidden="true" />
            Click to Unmute Stream
          </button>
        </div>
      )}

      {/* Loading State */}
      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 backdrop-blur-sm z-10 p-3">
          <Loader2
            className={`${compact ? 'w-6 h-6' : 'w-9 h-9'} text-[#7C5CFF] animate-spin`}
            aria-hidden="true"
          />
          {!compact && <p className="text-sm font-medium text-slate-200">{statusMessage}</p>}
        </div>
      )}

      {/* Offline or Error Recovery Overlay */}
      {(status === 'offline' || status === 'error') &&
        (compact ? (
          <div className="absolute inset-0 flex items-end bg-gradient-to-t from-black/85 via-black/25 to-transparent z-10 p-3 pointer-events-none">
            <span className="text-xs font-medium text-slate-200 truncate">
              {status === 'offline' ? `${displayName} is offline` : 'Stream interrupted'}
            </span>
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0B0E14]/90 backdrop-blur-sm z-10 p-6">
            <div className="max-w-md w-full rounded-2xl bg-[#141923] border border-white/10 p-7 text-center space-y-5">
              <Tv className="w-10 h-10 text-slate-400 mx-auto" aria-hidden="true" />
              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold text-white">
                  {status === 'offline' ? `${displayName} is Offline` : 'Stream Connection Interrupted'}
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">{statusMessage}</p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onBack}
                  className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-medium text-white whitespace-nowrap"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  Back to Browse
                </button>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-medium text-white whitespace-nowrap"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  Retry HLS
                </button>
              </div>
            </div>
          </div>
        ))}
    </div>
  );
}
