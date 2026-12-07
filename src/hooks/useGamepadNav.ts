import { useEffect, useRef, useState } from 'react';
import { logOperationError } from '../utils/errorLogger';
import {
  extractAggregatedGamepadState,
  type GamepadAction,
} from '../utils/gamepadInput';
import type { SpatialDirection } from '../utils/spatialNav';

export type { GamepadAction };

interface UseGamepadNavOptions {
  onAction: (action: GamepadAction) => void;
  onRightStickScroll?: (deltaY: number) => void;
}

const INITIAL_REPEAT_MS = 260;
const HOLD_REPEAT_MS = 125;

/**
 * Polls W3C Gamepad API (Xbox / DualSense / 8BitDo / Steam Deck controllers on Fedora Linux)
 * supporting standard & Linux non-standard D-Pad axes/hats, Left Analog Stick (with hold repeat),
 * Right Analog Stick scroll, A/B/X/Y face buttons, LB/RB bumpers, and Start/Menu.
 */
export function useGamepadNav({ onAction, onRightStickScroll }: UseGamepadNavOptions) {
  const [connectedGamepad, setConnectedGamepad] = useState<string | null>(null);
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const scrollRef = useRef(onRightStickScroll);
  scrollRef.current = onRightStickScroll;

  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }

    let rafId = 0;
    let errorLogged = false;
    const prevPressed = new Set<string>();
    const holdTimestamps = new Map<string, number>();
    const seenCenteredAxesByPad = new Map<number, Set<number>>();

    const triggerDiscrete = (key: string, action: GamepadAction, pressed: boolean) => {
      if (pressed && !prevPressed.has(key)) {
        prevPressed.add(key);
        actionRef.current(action);
      } else if (!pressed) {
        prevPressed.delete(key);
      }
    };

    const triggerDirectional = (
      key: string,
      action: SpatialDirection,
      pressed: boolean,
      now: number
    ) => {
      if (pressed) {
        if (!prevPressed.has(key)) {
          prevPressed.add(key);
          holdTimestamps.set(key, now + INITIAL_REPEAT_MS);
          actionRef.current(action);
        } else {
          const nextAt = holdTimestamps.get(key) ?? now;
          if (now >= nextAt) {
            holdTimestamps.set(key, now + HOLD_REPEAT_MS);
            actionRef.current(action);
          }
        }
      } else {
        prevPressed.delete(key);
        holdTimestamps.delete(key);
      }
    };

    const poll = (now: number) => {
      try {
        const pads = navigator.getGamepads();
        const aggregated = extractAggregatedGamepadState(pads, seenCenteredAxesByPad);

        if (!aggregated.activeName) {
          prevPressed.clear();
          holdTimestamps.clear();
          setConnectedGamepad((prev) => (prev ? null : prev));
          rafId = 0;
          return;
        }

        triggerDirectional('dir-up', 'ArrowUp', aggregated.directions.ArrowUp, now);
        triggerDirectional('dir-down', 'ArrowDown', aggregated.directions.ArrowDown, now);
        triggerDirectional('dir-left', 'ArrowLeft', aggregated.directions.ArrowLeft, now);
        triggerDirectional('dir-right', 'ArrowRight', aggregated.directions.ArrowRight, now);

        triggerDiscrete('btn-0', 'confirm', aggregated.buttons.confirm);
        triggerDiscrete('btn-1', 'back', aggregated.buttons.back);
        triggerDiscrete('btn-2', 'actionX', aggregated.buttons.actionX);
        triggerDiscrete('btn-3', 'actionY', aggregated.buttons.actionY);
        triggerDiscrete('btn-4', 'bumperLeft', aggregated.buttons.bumperLeft);
        triggerDiscrete('btn-5', 'bumperRight', aggregated.buttons.bumperRight);
        triggerDiscrete('btn-9', 'menu', aggregated.buttons.menu);

        if (aggregated.scrollDeltaY !== 0 && scrollRef.current) {
          scrollRef.current(aggregated.scrollDeltaY);
        }
      } catch (error: unknown) {
        if (!errorLogged) {
          errorLogged = true;
          logOperationError('gamepad.poll', error);
        }
        rafId = 0;
        return;
      }

      rafId = window.requestAnimationFrame(poll);
    };

    const startPolling = (name?: string) => {
      if (name) setConnectedGamepad(name);
      if (!rafId) {
        rafId = window.requestAnimationFrame(poll);
      }
    };

    const handleConnected = (e: GamepadEvent) => {
      if (typeof e.gamepad?.index === 'number') {
        seenCenteredAxesByPad.delete(e.gamepad.index);
      }
      startPolling(e.gamepad?.id || 'Game Controller');
    };

    const handleDisconnected = (e: GamepadEvent) => {
      if (typeof e.gamepad?.index === 'number') {
        seenCenteredAxesByPad.delete(e.gamepad.index);
      }
      try {
        const remaining = navigator.getGamepads().find(Boolean);
        setConnectedGamepad(remaining ? remaining.id || 'Game Controller' : null);
      } catch {
        setConnectedGamepad(null);
      }
    };

    window.addEventListener('gamepadconnected', handleConnected);
    window.addEventListener('gamepaddisconnected', handleDisconnected);

    try {
      const existing = navigator.getGamepads().find(Boolean);
      if (existing) {
        startPolling(existing.id || 'Game Controller');
      }
    } catch (error: unknown) {
      logOperationError('gamepad.init', error);
    }

    return () => {
      window.removeEventListener('gamepadconnected', handleConnected);
      window.removeEventListener('gamepaddisconnected', handleDisconnected);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return { connectedGamepad };
}
