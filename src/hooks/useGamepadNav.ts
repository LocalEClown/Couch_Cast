import { useEffect, useRef, useState } from 'react';
import { logOperationError } from '../utils/errorLogger';
import type { SpatialDirection } from '../utils/spatialNav';

export type GamepadAction =
  | SpatialDirection
  | 'confirm'
  | 'back'
  | 'actionX'
  | 'actionY'
  | 'bumperLeft'
  | 'bumperRight'
  | 'menu';

interface UseGamepadNavOptions {
  onAction: (action: GamepadAction) => void;
  onRightStickScroll?: (deltaY: number) => void;
}

const STICK_DEADZONE = 0.52;
const SCROLL_DEADZONE = 0.25;
const INITIAL_REPEAT_MS = 260;
const HOLD_REPEAT_MS = 125;

/**
 * Polls standard W3C Gamepad API (Xbox / DualSense / 8BitDo / Steam Deck controllers on Fedora Linux)
 * supporting D-Pad, Left Analog Stick (with hold repeat), Right Analog Stick scroll,
 * A/B/X/Y face buttons, LB/RB bumpers, and Start/Menu.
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
        let activeName: string | null = null;

        for (const pad of pads) {
          if (!pad) continue;
          if (!activeName) activeName = pad.id || 'Game Controller';

          const lx = pad.axes[0] ?? 0;
          const ly = pad.axes[1] ?? 0;
          const ry = pad.axes[3] ?? 0;

          const up = Boolean(pad.buttons[12]?.pressed) || ly < -STICK_DEADZONE;
          const down = Boolean(pad.buttons[13]?.pressed) || ly > STICK_DEADZONE;
          const left = Boolean(pad.buttons[14]?.pressed) || lx < -STICK_DEADZONE;
          const right = Boolean(pad.buttons[15]?.pressed) || lx > STICK_DEADZONE;

          triggerDirectional('dir-up', 'ArrowUp', up, now);
          triggerDirectional('dir-down', 'ArrowDown', down, now);
          triggerDirectional('dir-left', 'ArrowLeft', left, now);
          triggerDirectional('dir-right', 'ArrowRight', right, now);

          // Standard Gamepad Face & Shoulder Buttons
          triggerDiscrete('btn-0', 'confirm', Boolean(pad.buttons[0]?.pressed)); // A / Cross
          triggerDiscrete('btn-1', 'back', Boolean(pad.buttons[1]?.pressed)); // B / Circle
          triggerDiscrete('btn-2', 'actionX', Boolean(pad.buttons[2]?.pressed)); // X / Square
          triggerDiscrete('btn-3', 'actionY', Boolean(pad.buttons[3]?.pressed)); // Y / Triangle
          triggerDiscrete('btn-4', 'bumperLeft', Boolean(pad.buttons[4]?.pressed)); // LB / L1
          triggerDiscrete('btn-5', 'bumperRight', Boolean(pad.buttons[5]?.pressed)); // RB / R1
          triggerDiscrete('btn-9', 'menu', Boolean(pad.buttons[9]?.pressed)); // Start / Options

          // Right Stick vertical scrolling for chat / browse rows
          if (Math.abs(ry) > SCROLL_DEADZONE && scrollRef.current) {
            scrollRef.current(Math.round(ry * 16));
          }
        }

        if (!activeName) {
          setConnectedGamepad((prev) => (prev ? null : prev));
          rafId = 0;
          return;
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
      startPolling(e.gamepad?.id || 'Game Controller');
    };

    const handleDisconnected = () => {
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
