import { useState } from 'react';
import { Maximize2, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import type { StreamChannel, VideoQuality } from '../types/twitch';
import { HlsVideoPlayer } from './HlsVideoPlayer';

interface MiniPlayerPipProps {
  channel: StreamChannel;
  quality: VideoQuality;
  isMuted: boolean;
  volume: number;
  onMuteChange: (muted: boolean) => void;
  onExpand: (channel: StreamChannel) => void;
  onClose: () => void;
}

export function MiniPlayerPip({
  channel,
  quality,
  isMuted,
  volume,
  onMuteChange,
  onExpand,
  onClose,
}: MiniPlayerPipProps) {
  const [isPlaying, setIsPlaying] = useState(true);

  return (
    <aside
      role="region"
      aria-label={`Mini player: ${channel.displayName}`}
      data-testid="mini-player-pip"
      className="fixed bottom-5 right-5 z-40 w-[336px] sm:w-[376px] max-w-[calc(100vw-2.5rem)] rounded-xl overflow-hidden bg-[#111620] border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.75)]"
    >
      {/* 16:9 Live Video Preview + Top-Right X Stop Button */}
      <div className="relative aspect-video bg-black group">
        <button
          type="button"
          data-testid="pip-expand-btn"
          onClick={() => onExpand(channel)}
          aria-label={`Return to ${channel.displayName} stream`}
          className="tv-focusable block w-full h-full relative text-left focus:outline-none"
        >
          <HlsVideoPlayer
            channelLogin={channel.login}
            displayName={channel.displayName}
            poster={channel.thumbnail}
            quality={quality}
            isPlaying={isPlaying}
            isMuted={isMuted}
            volume={volume}
            showOsd={false}
            compact
            onMuteChange={onMuteChange}
            onPlaybackChange={setIsPlaying}
            onBack={onClose}
          />

          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 group-focus-within:bg-black/30 transition-colors"
          >
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-black/75 border border-white/20 text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
              <Maximize2 className="w-4 h-4" />
            </span>
          </span>
        </button>

        {/* Top-Right Close (Stop) Button */}
        <button
          type="button"
          data-testid="pip-close-btn"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close mini player"
          title="Stop mini player"
          className="tv-focusable absolute top-2 right-2 z-20 inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/75 hover:bg-black border border-white/20 text-white shadow-lg"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Compact Channel Info & Quick Audio/Play Controls */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[#111620] border-t border-white/10">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-white truncate">{channel.displayName}</div>
          <div className="text-[11px] text-slate-400 truncate">{channel.category}</div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="pip-play-btn"
            onClick={() => setIsPlaying((p) => !p)}
            aria-label={isPlaying ? 'Pause mini player' : 'Play mini player'}
            title={isPlaying ? 'Pause' : 'Play'}
            className="tv-focusable inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/[0.06] hover:bg-white/15 text-slate-200 hover:text-white"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            data-testid="pip-mute-btn"
            onClick={() => onMuteChange(!isMuted)}
            aria-label={isMuted ? 'Unmute mini player' : 'Mute mini player'}
            title={isMuted ? 'Unmute' : 'Mute'}
            className="tv-focusable inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/[0.06] hover:bg-white/15 text-slate-200 hover:text-white"
          >
            {isMuted ? (
              <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </aside>
  );
}
