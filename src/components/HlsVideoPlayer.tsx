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
  lowLatencyMode?: boolean;
  showVideoStats?: boolean;
  onLiveSyncStateChange?: (syncing: boolean) => void;
  onMuteChange: (muted: boolean) => void;
  onPlaybackChange: (playing: boolean) => void;
  onBack: () => void;
  onResolutionDetected?: (label: string) => void;
}

interface LiveVideoStatsSnapshot {
  resolution: string;
  fps: string;
  bitrate: string;
  latency: string;
  buffer: string;
  droppedFrames: string;
  codec: string;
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
  lowLatencyMode = true,
  showVideoStats = false,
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
  const [videoStats, setVideoStats] = useState<LiveVideoStatsSnapshot | null>(null);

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
      : `/api/twitch/hls/${encodeURIComponent(channelLogin)}.m3u8?t=${Date.now()}&low_latency=${
          lowLatencyMode ? '1' : '0'
        }`;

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
                  autoStartLoad: false,
                  backBufferLength: 30,
                  maxBufferLength: 30,
                  maxMaxBufferLength: 60,
                }
              : lowLatencyMode
                ? {
                    enableWorker: true,
                    lowLatencyMode: true,
                    autoStartLoad: false,
                    backBufferLength: 6,
                    maxBufferLength: 6,
                    maxMaxBufferLength: 12,
                    // Use explicit seconds instead of *Count so Twitch's inflated TARGETDURATION
                    // never multiplies target latency to 9-18s behind live.
                    liveSyncDuration: 1.8,
                    liveMaxLatencyDuration: 4.0,
                    maxLiveSyncPlaybackRate: 1.25,
                    liveDurationInfinity: true,
                    highBufferWatchdogPeriod: 1,
                  }
                : {
                    enableWorker: true,
                    lowLatencyMode: false,
                    autoStartLoad: false,
                    backBufferLength: 20,
                    maxBufferLength: 24,
                    maxMaxBufferLength: 45,
                    liveSyncDuration: 6.0,
                    liveMaxLatencyDuration: 12.0,
                    maxLiveSyncPlaybackRate: 1.15,
                    liveDurationInfinity: true,
                  }
          );
          hlsRef.current = hls;

          let recoveryAttempts = 0;

          hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
            if (cancelled) return;
            try {
              const targetIdx = selectHlsLevelForQuality(data.levels, qualityRef.current);
              hls.currentLevel = targetIdx;
              hls.nextLevel = targetIdx;
              hls.loadLevel = targetIdx;
              hls.startLoad(vodId ? 0 : -1);
              const chosen =
                targetIdx >= 0 ? data.levels[targetIdx] : data.levels[data.levels.length - 1];
              if (chosen?.height) {
                const fps = chosen.frameRate ? Math.round(chosen.frameRate) : 60;
                callbacksRef.current.onResolutionDetected?.(`${chosen.height}p${fps}`);
              }
            } catch (error: unknown) {
              logOperationError('hls.selectLevel', error, { channelLogin });
              hls.startLoad(vodId ? 0 : -1);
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
                Math.abs(video.currentTime - livePos) > 0.75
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
  }, [channelLogin, vodId, reloadNonce, liveSyncNonce, lowLatencyMode]);

  // Sample real live HLS & video playback telemetry only when user enables Video Stats in HD menu
  useEffect(() => {
    if (compact || !showVideoStats) {
      setVideoStats(null);
      return undefined;
    }

    const collectStats = () => {
      const video = videoRef.current;
      const hls = hlsRef.current;
      const curLevel =
        hls && hls.currentLevel >= 0 && hls.levels[hls.currentLevel]
          ? hls.levels[hls.currentLevel]
          : hls && hls.levels.length > 0
            ? hls.levels[hls.levels.length - 1]
            : null;

      const width = video?.videoWidth || curLevel?.width || 0;
      const height = video?.videoHeight || curLevel?.height || 0;
      const resolution = width > 0 && height > 0 ? `${width}×${height}` : qualityRef.current;
      const fpsNum = curLevel?.frameRate ? Math.round(curLevel.frameRate) : null;
      const fps = fpsNum ? `${fpsNum} fps` : '—';

      const levelBps = curLevel?.bitrate || hls?.bandwidthEstimate || 0;
      const bitrate =
        levelBps > 0
          ? levelBps >= 1_000_000
            ? `${(levelBps / 1_000_000).toFixed(2)} Mbps`
            : `${Math.round(levelBps / 1000)} Kbps`
          : '—';

      let latency = vodId ? 'VOD' : '—';
      if (!vodId && hls && typeof hls.latency === 'number' && Number.isFinite(hls.latency)) {
        latency = `${Math.max(0, hls.latency).toFixed(2)}s`;
      }

      let bufferSec = 0;
      if (video && video.buffered.length > 0) {
        const cur = video.currentTime;
        for (let i = 0; i < video.buffered.length; i += 1) {
          if (video.buffered.start(i) <= cur + 0.5 && video.buffered.end(i) >= cur) {
            bufferSec = Math.max(0, video.buffered.end(i) - cur);
            break;
          }
        }
      }
      const buffer = `${bufferSec.toFixed(1)}s`;

      let droppedFrames = '0';
      if (video && typeof video.getVideoPlaybackQuality === 'function') {
        const q = video.getVideoPlaybackQuality();
        droppedFrames = `${q.droppedVideoFrames} / ${q.totalVideoFrames}`;
      }

      const codec = curLevel?.videoCodec ? curLevel.videoCodec.split('.')[0].toUpperCase() : 'HLS';
      setVideoStats({ resolution, fps, bitrate, latency, buffer, droppedFrames, codec });
    };

    collectStats();
    const timer = window.setInterval(collectStats, 1000);
    return () => window.clearInterval(timer);
  }, [compact, showVideoStats, vodId]);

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

      {/* Optional Live Video Stats HUD (toggled in HD Quality menu; off by default) */}
      {!compact && showVideoStats && videoStats && (
        <div
          data-testid="video-stats-overlay"
          className={`pointer-events-none absolute left-6 z-20 w-64 rounded-xl bg-[#0B0E14]/88 border border-white/15 backdrop-blur-md px-3.5 py-2.5 shadow-xl transition-[top] duration-300 ${
            showOsd ? 'top-24' : 'top-5'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-white/10">
            <span className="text-[11px] font-semibold text-white tracking-tight">Video Stats</span>
            <span className="font-mono text-[10px] text-[#C4B5FD]">
              {vodId ? 'VOD' : lowLatencyMode ? 'Low Latency' : 'Standard'}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
            <dt className="text-slate-400">Resolution</dt>
            <dd className="text-right text-slate-100">{videoStats.resolution}</dd>
            <dt className="text-slate-400">Frame Rate</dt>
            <dd className="text-right text-slate-100">{videoStats.fps}</dd>
            <dt className="text-slate-400">Bitrate</dt>
            <dd className="text-right text-slate-100">{videoStats.bitrate}</dd>
            <dt className="text-slate-400">Latency</dt>
            <dd className="text-right text-emerald-300">{videoStats.latency}</dd>
            <dt className="text-slate-400">Buffer</dt>
            <dd className="text-right text-slate-100">{videoStats.buffer}</dd>
            <dt className="text-slate-400">Dropped</dt>
            <dd className="text-right text-slate-100">{videoStats.droppedFrames}</dd>
            <dt className="text-slate-400">Codec</dt>
            <dd className="text-right text-slate-300">{videoStats.codec}</dd>
          </dl>
        </div>
      )}

      {/* Autoplay-muted helper button */}
      {!compact && status === 'playing' && autoplayMutedNotice && isMuted && (
        <div
          className={`absolute left-6 z-20 transition-[top] duration-300 ${
            showVideoStats ? 'top-72' : 'top-24'
          }`}
        >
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
