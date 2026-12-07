import { useCallback, useEffect, useRef, useState } from 'react';
import { HeartOff, X } from 'lucide-react';
import type { StreamChannel } from '../types/twitch';

interface UnfollowHoldDialogProps {
  channel: StreamChannel | null;
  isOpen: boolean;
  onCancel: () => void;
  onConfirmUnfollow: (login: string) => void;
}

const HOLD_DURATION_MS = 1000;

export function UnfollowHoldDialog({
  channel,
  isOpen,
  onCancel,
  onConfirmUnfollow,
}: UnfollowHoldDialogProps) {
  const yesBtnRef = useRef<HTMLButtonElement>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const rafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number | null>(null);
  const completedRef = useRef(false);

  const stopHold = useCallback(() => {
    holdStartRef.current = null;
    setIsHolding(false);
    setHoldProgress(0);
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startHold = useCallback(() => {
    if (!channel || completedRef.current) return;
    if (holdStartRef.current !== null) return;
    setIsHolding(true);
    holdStartRef.current = performance.now();

    const tick = (now: number) => {
      if (holdStartRef.current === null || !channel) return;
      const elapsed = now - holdStartRef.current;
      const pct = Math.min(1, elapsed / HOLD_DURATION_MS);
      setHoldProgress(pct);
      if (pct >= 1) {
        completedRef.current = true;
        holdStartRef.current = null;
        rafRef.current = null;
        setIsHolding(false);
        setHoldProgress(1);
        onConfirmUnfollow(channel.login);
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [channel, onConfirmUnfollow]);

  useEffect(() => {
    if (!isOpen) {
      completedRef.current = false;
      stopHold();
      return;
    }
    completedRef.current = false;
    setHoldProgress(0);
    const timer = window.setTimeout(() => {
      yesBtnRef.current?.focus({ preventScroll: true });
    }, 25);
    return () => {
      window.clearTimeout(timer);
      stopHold();
    };
  }, [isOpen, stopHold]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const onHoldStart = () => {
      if (document.activeElement === yesBtnRef.current) {
        startHold();
      }
    };
    const onHoldEnd = () => {
      stopHold();
    };

    window.addEventListener('couchcast:hold-start', onHoldStart);
    window.addEventListener('couchcast:hold-end', onHoldEnd);
    return () => {
      window.removeEventListener('couchcast:hold-start', onHoldStart);
      window.removeEventListener('couchcast:hold-end', onHoldEnd);
    };
  }, [isOpen, startHold, stopHold]);

  if (!isOpen || !channel) return null;

  const pctRounded = Math.round(holdProgress * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unfollow-dialog-title"
      data-testid="unfollow-hold-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-[#111620] border border-white/15 p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 shrink-0">
              <HeartOff className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="unfollow-dialog-title" className="text-lg font-semibold text-white">
                Unfollow {channel.displayName}?
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Hold <strong className="text-slate-200">Yes</strong> for 1 second to unfollow.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel unfollow"
            className="tv-focusable p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            data-testid="unfollow-hold-cancel-btn"
            onClick={onCancel}
            className="tv-focusable flex-1 px-4 py-3 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-sm font-semibold text-slate-200"
          >
            No, Keep
          </button>

          <button
            ref={yesBtnRef}
            type="button"
            data-testid="unfollow-hold-yes-btn"
            data-tv-autofocus="true"
            data-hold-confirm="true"
            onPointerDown={(e) => {
              if (e.button === 0) startHold();
            }}
            onPointerUp={stopHold}
            onPointerLeave={stopHold}
            onPointerCancel={stopHold}
            onBlur={stopHold}
            onClick={(e) => {
              // Require holding for 1s; plain clicks without finishing hold do nothing
              e.preventDefault();
            }}
            className="tv-focusable relative flex-1 overflow-hidden px-4 py-3 rounded-xl bg-rose-600/25 hover:bg-rose-600/35 border border-rose-500/50 text-sm font-semibold text-white select-none"
          >
            <span
              aria-hidden="true"
              className="absolute inset-y-0 left-0 bg-rose-500 transition-none pointer-events-none"
              style={{ width: `${pctRounded}%` }}
            />
            <span className="relative z-10 inline-flex items-center justify-center gap-2 font-mono tabular-nums">
              {isHolding ? `Holding... ${pctRounded}%` : 'Yes (Hold 1s)'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
