import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { StreamChannel } from '../types/twitch';

const POINTER_HOLD_MS = 450;

export function useChannelHold(
  onSelectChannel: (channel: StreamChannel) => void,
  onInspectChannel?: (channel: StreamChannel) => void
) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickLoginRef = useRef<string | null>(null);

  const cancelPendingHold = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  };

  const getHoldHandlers = (channel: StreamChannel) => ({
    'data-channel-hold': 'true' as const,
    'data-channel-login': channel.login,
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !onInspectChannel) return;
      cancelPendingHold();
      suppressClickLoginRef.current = null;
      startPosRef.current = { x: e.clientX, y: e.clientY };
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        startPosRef.current = null;
        suppressClickLoginRef.current = channel.login;
        onInspectChannel(channel);
      }, POINTER_HOLD_MS);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (!startPosRef.current) return;
      if (
        Math.hypot(e.clientX - startPosRef.current.x, e.clientY - startPosRef.current.y) > 12
      ) {
        cancelPendingHold();
      }
    },
    onPointerUp: () => {
      cancelPendingHold();
    },
    onPointerCancel: () => {
      cancelPendingHold();
      suppressClickLoginRef.current = null;
    },
    onPointerLeave: () => {
      cancelPendingHold();
    },
    onClick: () => {
      if (suppressClickLoginRef.current === channel.login) {
        suppressClickLoginRef.current = null;
        return;
      }
      suppressClickLoginRef.current = null;
      onSelectChannel(channel);
    },
  });

  return { getHoldHandlers };
}
