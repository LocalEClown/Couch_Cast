import { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';
import type { PinnedLiveAlert, StreamChannel } from '../types/twitch';

interface PinnedLivePillProps {
  alert: PinnedLiveAlert | null;
  hasTopBanner?: boolean;
  onFocusChange: (focused: boolean) => void;
  onOpenChannel: (channel: StreamChannel) => void;
}

export function PinnedLivePill({
  alert,
  hasTopBanner = false,
  onFocusChange,
  onOpenChannel,
}: PinnedLivePillProps) {
  const [entered, setEntered] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const loginKey = alert?.channel.login ?? '';
  const triggeredAt = alert?.triggeredAt ?? 0;

  useEffect(() => {
    setAvatarFailed(false);
    if (!alert) {
      setEntered(false);
      return undefined;
    }
    setEntered(false);
    const raf = window.requestAnimationFrame(() => {
      setEntered(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [alert, loginKey, triggeredAt]);

  if (!alert) return null;

  const { channel } = alert;
  const showAvatar = Boolean(channel.avatarUrl) && !avatarFailed;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pinned-live-pill-wrapper"
      className={`fixed left-6 ${hasTopBanner ? 'top-32' : 'top-24'} z-40 transition-all duration-300 ease-out ${
        entered ? 'translate-x-0 opacity-100' : '-translate-x-[120%] opacity-0'
      }`}
    >
      <button
        type="button"
        data-testid="pinned-live-pill"
        data-channel-login={channel.login}
        onFocus={() => onFocusChange(true)}
        onBlur={() => onFocusChange(false)}
        onMouseEnter={() => onFocusChange(true)}
        onMouseLeave={() => onFocusChange(false)}
        onClick={() => onOpenChannel(channel)}
        aria-label={`Open ${channel.displayName}, pinned channel is now live`}
        className="tv-focusable inline-flex items-center gap-3 pl-2 pr-4 py-2 rounded-full bg-[#141923]/95 hover:bg-[#1E2534] border border-rose-500/55 shadow-2xl backdrop-blur-md text-left max-w-[340px]"
      >
        {showAvatar ? (
          <img
            src={channel.avatarUrl}
            alt={channel.displayName}
            referrerPolicy="no-referrer"
            onError={() => setAvatarFailed(true)}
            className="w-8 h-8 rounded-full object-cover ring-2 ring-rose-500 shrink-0"
          />
        ) : (
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-rose-500/20 border border-rose-500/50 text-rose-400 shrink-0">
            <Radio className="w-4 h-4" aria-hidden="true" />
          </span>
        )}

        <span className="text-sm text-white truncate">
          <strong className="font-semibold">{channel.displayName}</strong>{' '}
          <span className="text-slate-200">is live!</span>
        </span>
      </button>
    </div>
  );
}
