import { useEffect, useRef, useState } from 'react';
import { Radio } from 'lucide-react';
import type { PinnedLiveAlert, StreamChannel } from '../types/twitch';

interface PinnedLivePillProps {
  alert: PinnedLiveAlert | null;
  hasTopBanner?: boolean;
  onFocusChange: (focused: boolean) => void;
  onOpenChannel: (channel: StreamChannel) => void;
}

const EXIT_SLIDE_MS = 320;

export function PinnedLivePill({
  alert,
  hasTopBanner = false,
  onFocusChange,
  onOpenChannel,
}: PinnedLivePillProps) {
  const [renderedAlert, setRenderedAlert] = useState<PinnedLiveAlert | null>(alert);
  const renderedAlertRef = useRef<PinnedLiveAlert | null>(alert);
  const [phase, setPhase] = useState<'entering' | 'visible' | 'exiting'>('entering');
  const [avatarFailed, setAvatarFailed] = useState(false);

  const loginKey = alert?.channel.login ?? '';
  const triggeredAt = alert?.triggeredAt ?? 0;

  useEffect(() => {
    if (alert) {
      setAvatarFailed(false);
      renderedAlertRef.current = alert;
      setRenderedAlert(alert);
      setPhase('entering');
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setPhase('visible');
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }

    if (!renderedAlertRef.current) {
      return undefined;
    }

    setPhase('exiting');
    const exitTimer = window.setTimeout(() => {
      renderedAlertRef.current = null;
      setRenderedAlert(null);
      setPhase('entering');
    }, EXIT_SLIDE_MS);
    return () => window.clearTimeout(exitTimer);
  }, [alert, loginKey, triggeredAt]);

  if (!renderedAlert) return null;

  const { channel } = renderedAlert;
  const showAvatar = Boolean(channel.avatarUrl) && !avatarFailed;
  const isVisible = phase === 'visible';
  const isExiting = phase === 'exiting';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-hidden={isExiting || undefined}
      data-testid="pinned-live-pill-wrapper"
      data-state={phase}
      className={`fixed left-6 ${hasTopBanner ? 'top-32' : 'top-24'} z-40 transition-all duration-300 ${
        isVisible
          ? 'translate-x-0 opacity-100 ease-out'
          : '-translate-x-[130%] opacity-0 ease-in pointer-events-none'
      }`}
    >
      <div className="relative inline-flex rounded-full">
        <span
          aria-hidden="true"
          data-testid="pinned-live-pill-ring"
          className="cc-live-pill-ring pointer-events-none absolute -inset-[1.5px] rounded-full overflow-hidden bg-rose-500/20"
        />
        <button
          type="button"
          data-testid={isExiting ? 'pinned-live-pill-exiting' : 'pinned-live-pill'}
          data-channel-login={channel.login}
          disabled={isExiting}
          tabIndex={isExiting ? -1 : undefined}
          onFocus={() => {
            if (!isExiting) onFocusChange(true);
          }}
          onBlur={() => onFocusChange(false)}
          onMouseEnter={() => {
            if (!isExiting) onFocusChange(true);
          }}
          onMouseLeave={() => onFocusChange(false)}
          onClick={() => {
            if (!isExiting) onOpenChannel(channel);
          }}
          aria-label={`Open ${channel.displayName}, pinned channel is now live`}
          className="tv-focusable relative z-10 inline-flex items-center gap-3 pl-2 pr-4 py-2 rounded-full bg-[#141923] hover:bg-[#1E2534] text-left max-w-[340px]"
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
    </div>
  );
}
