import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import type { PreviewQuality } from '../types/twitch';
import { resolveLocalHlsManifestUrls, selectHlsLevelForQuality } from '../utils/bttvParser';
import { logOperationError } from '../utils/errorLogger';

interface LiveStreamPreviewProps {
  channelLogin: string;
  displayName: string;
  thumbnail: string;
  enabled: boolean;
  active: boolean;
  previewQuality: PreviewQuality;
  imgClassName?: string;
}

export function LiveStreamPreview({
  channelLogin,
  displayName,
  thumbnail,
  enabled,
  active,
  previewQuality,
  imgClassName = 'w-full h-full object-cover',
}: LiveStreamPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [detectedHeight, setDetectedHeight] = useState<number | null>(null);

  const shouldStream = enabled && active;

  useEffect(() => {
    const video = videoRef.current;

    const teardown = () => {
      try {
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
        if (video) {
          video.pause();
          video.removeAttribute('src');
          video.load();
        }
      } catch (error: unknown) {
        logOperationError('preview.teardown', error, { channelLogin });
      }
      setPreviewPlaying(false);
      setDetectedHeight(null);
    };

    if (!shouldStream || !video) {
      teardown();
      return;
    }

    let cancelled = false;
    const abortController = new AbortController();

    // Brief hover/focus intent delay so fast D-pad/mouse scans don't spawn redundant HLS sessions
    const delayTimer = window.setTimeout(() => {
      (async () => {
        try {
          const url = `/api/twitch/hls/${encodeURIComponent(channelLogin)}.m3u8`;
          const res = await fetch(url, {
            cache: 'no-store',
            signal: abortController.signal,
          });
          if (cancelled || !res.ok) return;

          const rawManifest = await res.text();
          if (cancelled || !rawManifest.includes('#EXTM3U')) return;

          const manifest = resolveLocalHlsManifestUrls(rawManifest, window.location.origin);
          const blob = new Blob([manifest], { type: 'application/vnd.apple.mpegurl' });
          const blobUrl = URL.createObjectURL(blob);

          if (Hls.isSupported()) {
            const hls = new Hls({
              enableWorker: true,
              lowLatencyMode: true,
              maxBufferLength: 6,
              backBufferLength: 4,
              liveSyncDurationCount: 2,
              capLevelToPlayerSize: false,
            });
            hlsRef.current = hls;

            hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
              if (cancelled) return;
              try {
                const idx = selectHlsLevelForQuality(data.levels, previewQuality);
                if (idx >= 0) {
                  hls.currentLevel = idx;
                  hls.loadLevel = idx;
                  const chosen = data.levels[idx];
                  if (chosen?.height) setDetectedHeight(chosen.height);
                }
                video.muted = true;
                void video.play().catch(() => {
                  // Ignore autoplay rejections on preview tiles
                });
              } catch (error: unknown) {
                logOperationError('preview.selectLevel', error, { channelLogin, previewQuality });
              }
            });

            hls.on(Hls.Events.ERROR, (_event, data) => {
              if (data.fatal && !cancelled) {
                teardown();
              }
            });

            hls.once(Hls.Events.MANIFEST_LOADED, () => {
              try {
                URL.revokeObjectURL(blobUrl);
              } catch {
                // ignore
              }
            });

            hls.loadSource(blobUrl);
            hls.attachMedia(video);
          } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.muted = true;
            video.src = url;
            void video.play().catch(() => {
              // ignore
            });
          }
        } catch (error: unknown) {
          if (!cancelled && !(error instanceof DOMException && error.name === 'AbortError')) {
            logOperationError('preview.load', error, { channelLogin, previewQuality });
          }
        }
      })();
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(delayTimer);
      abortController.abort();
      teardown();
    };
  }, [shouldStream, channelLogin, previewQuality]);

  return (
    <div
      data-testid="stream-preview-surface"
      data-preview-active={shouldStream ? 'true' : 'false'}
      data-preview-playing={previewPlaying ? 'true' : 'false'}
      data-preview-quality={previewQuality}
      className="relative w-full h-full overflow-hidden bg-[#0B0E14]"
    >
      <img
        src={thumbnail}
        alt={`${displayName} stream preview`}
        referrerPolicy="no-referrer"
        className={imgClassName}
      />

      <video
        ref={videoRef}
        muted
        playsInline
        onPlaying={() => setPreviewPlaying(true)}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 pointer-events-none ${
          previewPlaying ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {previewPlaying && (
        <span className="pointer-events-none absolute top-2.5 right-2.5 z-10 px-2 py-0.5 rounded bg-black/75 border border-white/15 font-mono text-[11px] font-medium text-slate-200 backdrop-blur-sm">
          {detectedHeight ? `${detectedHeight}p` : previewQuality} PREVIEW
        </span>
      )}
    </div>
  );
}
