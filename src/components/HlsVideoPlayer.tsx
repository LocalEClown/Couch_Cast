import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ArrowDown, ArrowLeft, ArrowUp, Loader2, RefreshCw, Volume2 } from 'lucide-react';
import type { VideoQuality } from '../types/twitch';
import { resolveLocalHlsManifestUrls, selectHlsLevelForQuality } from '../utils/bttvParser';
import {
  buildHlsPlayerConfig,
  computeNextAdaptiveLowLatencySyncCount,
  decideHlsFatalRecovery,
  evaluateBufferQualityShift,
  formatHlsLevelLabel,
  getHighestVideoQualityRank,
  type BufferQualityShift,
} from '../utils/hlsQualityState';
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

const MAX_AUTO_RECONNECTS = 3;
const RAISED_INDICATOR_MS = 5500;
const HEALTHY_PLAYBACK_RESET_MS = 15000;

function applyQualityToHls(hls: Hls, targetQuality: VideoQuality): number {
  if (targetQuality === 'auto') {
    hls.autoLevelCapping = -1;
    hls.currentLevel = -1;
    hls.nextLevel = -1;
    hls.loadLevel = -1;
    return -1;
  }

  const targetIdx = selectHlsLevelForQuality(hls.levels, targetQuality);
  if (targetIdx >= 0) {
    hls.autoLevelCapping = -1;
    hls.currentLevel = targetIdx;
    hls.nextLevel = targetIdx;
    hls.loadLevel = targetIdx;
  }
  return targetIdx;
}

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
  const [qualityShift, setQualityShift] = useState<BufferQualityShift | null>(null);

  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const qualityShiftRef = useRef<BufferQualityShift | null>(null);
  qualityShiftRef.current = qualityShift;

  const autoReconnectCountRef = useRef(0);
  const lastStreamKeyRef = useRef<string>('');
  const lastLevelRankRef = useRef<number | null>(null);
  const maxLevelRankRef = useRef<number>(0);
  const manualSwitchRef = useRef<boolean>(false);
  const shiftTimerRef = useRef<number | null>(null);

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

  const clearShiftTimer = () => {
    if (shiftTimerRef.current !== null) {
      window.clearTimeout(shiftTimerRef.current);
      shiftTimerRef.current = null;
    }
  };

  useEffect(() => {
    let cancelled = false;
    const video = videoRef.current;
    if (!video) return;

    const streamKey = `${channelLogin}::${vodId ?? ''}`;
    if (lastStreamKeyRef.current !== streamKey) {
      lastStreamKeyRef.current = streamKey;
      autoReconnectCountRef.current = 0;
    }

    clearShiftTimer();
    setQualityShift(null);
    qualityShiftRef.current = null;
    lastLevelRankRef.current = null;
    maxLevelRankRef.current = 0;
    manualSwitchRef.current = false;

    const fetchController = new AbortController();
    let reconnectTimer: number | null = null;
    let healthyTimer: number | null = null;

    const clearEffectTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (healthyTimer !== null) {
        window.clearTimeout(healthyTimer);
        healthyTimer = null;
      }
      clearShiftTimer();
    };

    const isBenignAbort = (err: unknown): boolean =>
      cancelled || (err instanceof DOMException && err.name === 'AbortError');

    setStatus('loading');
    setStatusMessage(
      vodId
        ? `Loading VOD: ${vodTitle || `#${vodId}`}...`
        : autoReconnectCountRef.current > 0
          ? `Reconnecting #${channelLogin} stream...`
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
          autoReconnectCountRef.current = 0;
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
          autoReconnectCountRef.current = 0;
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
          const commonHlsConfig = {
            enableWorker: true,
            autoStartLoad: false,
            capLevelToPlayerSize: false,
            capLevelOnFPSDrop: false,
            fragLoadingMaxRetry: 6,
            levelLoadingMaxRetry: 6,
            manifestLoadingMaxRetry: 4,
          };

          const playbackModeConfig = buildHlsPlayerConfig({
            isVod: Boolean(vodId),
            lowLatencyMode,
          });
          const hls = new Hls({
            ...commonHlsConfig,
            ...playbackModeConfig,
          });
          hlsRef.current = hls;

          let mediaRecoveryAttempts = 0;
          let networkRecoveryAttempts = 0;
          let isRefreshingManifest = false;
          let recentBufferStallTimestamps: number[] = [];

          const scheduleHealthyReset = () => {
            if (healthyTimer !== null) {
              window.clearTimeout(healthyTimer);
            }
            healthyTimer = window.setTimeout(() => {
              if (cancelled) return;
              mediaRecoveryAttempts = 0;
              networkRecoveryAttempts = 0;
              autoReconnectCountRef.current = 0;
            }, HEALTHY_PLAYBACK_RESET_MS);
          };

          hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
            if (cancelled) return;
            try {
              video.defaultPlaybackRate = 1;
              video.playbackRate = 1;
              maxLevelRankRef.current = getHighestVideoQualityRank(data.levels);
              const targetIdx = applyQualityToHls(hls, qualityRef.current);
              hls.startLoad(vodId ? 0 : -1);
              const chosen =
                targetIdx >= 0 ? data.levels[targetIdx] : data.levels[data.levels.length - 1];
              const detectedLabel = formatHlsLevelLabel(chosen);
              if (detectedLabel) {
                callbacksRef.current.onResolutionDetected?.(detectedLabel);
              }
            } catch (error: unknown) {
              logOperationError('hls.selectLevel', error, { channelLogin });
              hls.startLoad(vodId ? 0 : -1);
            }
            void startPlayback();
          });

          hls.on(Hls.Events.FRAG_BUFFERED, () => {
            if (cancelled) return;
            if (
              mediaRecoveryAttempts > 0 ||
              networkRecoveryAttempts > 0 ||
              autoReconnectCountRef.current > 0
            ) {
              scheduleHealthyReset();
            }
          });

          hls.on(Hls.Events.LEVEL_LOADING, (_event, data) => {
            if (cancelled) return;
            const lockedQuality = qualityRef.current;
            if (lockedQuality === 'auto' || hls.levels.length === 0) return;
            const lockedIdx = selectHlsLevelForQuality(hls.levels, lockedQuality);
            if (lockedIdx >= 0 && (data.level !== lockedIdx || hls.autoLevelEnabled)) {
              applyQualityToHls(hls, lockedQuality);
            }
          });

          hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
            if (cancelled) return;
            try {
              const lockedQuality = qualityRef.current;
              const isAutoMode = lockedQuality === 'auto';

              // Strictly enforce locked resolution so ABR / buffer never changes it
              if (!isAutoMode && hls.levels.length > 0) {
                const lockedIdx = selectHlsLevelForQuality(hls.levels, lockedQuality);
                if (lockedIdx >= 0 && (data.level !== lockedIdx || hls.autoLevelEnabled)) {
                  applyQualityToHls(hls, lockedQuality);
                }
              }

              const lvl = hls.levels[data.level];
              const label = formatHlsLevelLabel(lvl);
              if (label) {
                callbacksRef.current.onResolutionDetected?.(label);
              }

              const wasManual = manualSwitchRef.current;
              manualSwitchRef.current = false;

              const { nextRank, nextShift } = evaluateBufferQualityShift({
                isAutoMode,
                isManualSwitch: wasManual,
                previousRank: lastLevelRankRef.current,
                nextLevel: lvl,
                maxLevelRank: maxLevelRankRef.current,
                currentShift: qualityShiftRef.current,
              });
              lastLevelRankRef.current = nextRank;

              clearShiftTimer();
              setQualityShift(nextShift);
              qualityShiftRef.current = nextShift;

              if (nextShift && nextShift.direction === 'raised') {
                shiftTimerRef.current = window.setTimeout(() => {
                  if (cancelled) return;
                  if (nextShift.belowPeak) {
                    const settled: BufferQualityShift = {
                      direction: 'lowered',
                      label: nextShift.label,
                      belowPeak: true,
                    };
                    setQualityShift(settled);
                    qualityShiftRef.current = settled;
                  } else {
                    setQualityShift(null);
                    qualityShiftRef.current = null;
                  }
                }, RAISED_INDICATOR_MS);
              }
            } catch (error: unknown) {
              logOperationError('hls.levelSwitched', error, { channelLogin });
            }
          });

          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (cancelled || isRefreshingManifest) return;
            if (!data.fatal) {
              if (
                !vodId &&
                lowLatencyMode &&
                data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR
              ) {
                const currentSync =
                  typeof hls.config.liveSyncDurationCount === 'number'
                    ? hls.config.liveSyncDurationCount
                    : 2.2;
                const currentMax =
                  typeof hls.config.liveMaxLatencyDurationCount === 'number'
                    ? hls.config.liveMaxLatencyDurationCount
                    : 6.5;
                const adjustment = computeNextAdaptiveLowLatencySyncCount({
                  currentSyncDurationCount: currentSync,
                  currentMaxLatencyDurationCount: currentMax,
                  stallTimestampsMs: recentBufferStallTimestamps,
                  nowMs: Date.now(),
                });
                recentBufferStallTimestamps = adjustment.recentStallTimestampsMs;
                if (adjustment.adjusted) {
                  hls.config.liveSyncDurationCount = adjustment.nextSyncDurationCount;
                  hls.config.liveMaxLatencyDurationCount = adjustment.nextMaxLatencyDurationCount;
                }
              }
              return;
            }

            const errorType: 'network' | 'media' | 'other' =
              data.type === Hls.ErrorTypes.MEDIA_ERROR
                ? 'media'
                : data.type === Hls.ErrorTypes.NETWORK_ERROR
                  ? 'network'
                  : 'other';

            const action = decideHlsFatalRecovery({
              errorType,
              mediaAttempts: mediaRecoveryAttempts,
              networkAttempts: networkRecoveryAttempts,
              autoReconnects: autoReconnectCountRef.current,
              maxAutoReconnects: MAX_AUTO_RECONNECTS,
            });

            if (action === 'recover-media') {
              mediaRecoveryAttempts += 1;
              hls.recoverMediaError();
              applyQualityToHls(hls, qualityRef.current);
              return;
            }

            if (action === 'swap-audio-and-recover') {
              mediaRecoveryAttempts += 1;
              hls.swapAudioCodec();
              hls.recoverMediaError();
              applyQualityToHls(hls, qualityRef.current);
              return;
            }

            if (action === 'restart-load') {
              networkRecoveryAttempts += 1;
              hls.startLoad();
              applyQualityToHls(hls, qualityRef.current);
              return;
            }

            if (action === 'refresh-manifest') {
              isRefreshingManifest = true;
              autoReconnectCountRef.current += 1;
              const backoffMs = 650 * autoReconnectCountRef.current;
              setStatus('loading');
              setStatusMessage(`Reconnecting #${channelLogin} stream...`);
              cleanupHls();
              reconnectTimer = window.setTimeout(() => {
                if (!cancelled) {
                  setReloadNonce((n) => n + 1);
                }
              }, backoffMs);
              return;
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
      clearEffectTimers();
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

  // Sync quality preference with active HLS levels (Auto = adaptive, explicit resolution = strict lock)
  useEffect(() => {
    clearShiftTimer();
    setQualityShift(null);
    qualityShiftRef.current = null;
    manualSwitchRef.current = true;

    const hls = hlsRef.current;
    if (!hls || hls.levels.length === 0) return;
    try {
      const targetIdx = applyQualityToHls(hls, quality);
      if (targetIdx >= 0) {
        const chosen = hls.levels[targetIdx];
        const label = formatHlsLevelLabel(chosen);
        if (label) {
          callbacksRef.current.onResolutionDetected?.(label);
        }
      }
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

      {/* Subtle Bottom-Left Buffer/ABR Quality Shift Indicator (Auto mode only) */}
      {!compact && status === 'playing' && quality === 'auto' && qualityShift && (
        <div
          data-testid="buffer-quality-indicator"
          data-direction={qualityShift.direction}
          aria-live="polite"
          title={
            qualityShift.direction === 'lowered'
              ? `Buffer lowered quality to ${qualityShift.label}`
              : `Buffer raised quality to ${qualityShift.label}`
          }
          className={`pointer-events-none absolute left-4 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0B0E14]/80 border backdrop-blur-md shadow-lg font-mono text-[11px] font-semibold tabular-nums transition-[bottom,opacity] duration-300 ${
            showOsd ? 'bottom-20' : 'bottom-4'
          } ${
            qualityShift.direction === 'lowered'
              ? 'border-amber-400/35 text-amber-300'
              : 'border-emerald-400/35 text-emerald-300'
          }`}
        >
          {qualityShift.direction === 'lowered' ? (
            <ArrowDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ArrowUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{qualityShift.label}</span>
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
            <span className="text-xs font-medium text-slate-200 truncate flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full animate-pulse ${
                  status === 'offline' ? 'bg-rose-500' : 'bg-amber-400'
                }`}
              />
              {status === 'offline' ? 'Stream offline' : 'Stream interrupted'}
            </span>
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-[2px] z-10 p-6">
            <div className="max-w-md w-full rounded-2xl bg-[#141923]/95 border border-white/15 p-7 text-center space-y-5 shadow-2xl">
              <div
                className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border text-xs font-semibold uppercase tracking-wider animate-pulse ${
                  status === 'offline'
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                    : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full animate-ping ${
                    status === 'offline' ? 'bg-rose-400' : 'bg-amber-400'
                  }`}
                />
                {status === 'offline' ? 'Stream offline' : 'Stream interrupted'}
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold text-white">
                  {status === 'offline' ? `${displayName} is Offline` : 'Stream Connection Interrupted'}
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">{statusMessage}</p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  data-testid="offline-back-btn"
                  onClick={onBack}
                  className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-medium text-white whitespace-nowrap shadow-lg transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  Back to Browse
                </button>
                <button
                  type="button"
                  data-testid="offline-reload-btn"
                  onClick={() => {
                    autoReconnectCountRef.current = 0;
                    setReloadNonce((n) => n + 1);
                  }}
                  className="tv-focusable inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-sm font-medium text-white whitespace-nowrap shadow-lg transition-colors"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  Try reloading
                </button>
              </div>
            </div>
          </div>
        ))}
    </div>
  );
}
