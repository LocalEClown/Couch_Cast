import { useEffect, useRef, useState } from 'react';
import { logOperationError } from '../utils/errorLogger';
import {
  DEFAULT_GAMEPAD_BINDINGS,
  type GamepadBindableAction,
  type GamepadBindingsConfig,
  type ResolvedGamepadMappingProfile,
} from '../utils/gamepadBindings';
import {
  createGamepadAxisCalibrationState,
  extractAggregatedGamepadState,
  shouldAcceptGamepadInput,
  type GamepadAction,
  type GamepadLiveInputSnapshot,
} from '../utils/gamepadInput';
import type { SpatialDirection } from '../utils/spatialNav';

export type { GamepadAction };

interface UseGamepadNavOptions {
  bindings?: GamepadBindingsConfig;
  captureRawButton?: boolean;
  trackLiveInput?: boolean;
  onRawButtonCaptured?: (buttonIndex: number) => void;
  onAction: (action: GamepadAction) => void;
  onRightStickScroll?: (deltaY: number) => void;
  onConfirmHoldChange?: (held: boolean) => void;
}

const INITIAL_REPEAT_MS = 260;
const HOLD_REPEAT_MS = 125;
const CHANNEL_HOLD_MS = 450;
const REFOCUS_SETTLE_MS = 200;

const DISCRETE_ACTIONS: ReadonlyArray<GamepadBindableAction> = [
  'back',
  'actionX',
  'actionY',
  'bumperLeft',
  'bumperRight',
  'menu',
  'playPause',
  'toggleChatLayout',
  'toggleQuality',
];

const REPEATABLE_BUTTON_ACTIONS: ReadonlyArray<GamepadBindableAction> = [
  'volumeUp',
  'volumeDown',
];

function serializeLiveInput(snapshot: GamepadLiveInputSnapshot): string {
  return [
    snapshot.pressedButtonIndices.join(','),
    snapshot.dpad.up ? 1 : 0,
    snapshot.dpad.down ? 1 : 0,
    snapshot.dpad.left ? 1 : 0,
    snapshot.dpad.right ? 1 : 0,
    snapshot.leftStick.x.toFixed(2),
    snapshot.leftStick.y.toFixed(2),
    snapshot.rightStick.x.toFixed(2),
    snapshot.rightStick.y.toFixed(2),
    Math.round(snapshot.triggers.lt * 10),
    Math.round(snapshot.triggers.rt * 10),
  ].join('|');
}

/**
 * Polls W3C Gamepad API (Xbox / DualSense / 8BitDo / Steam Deck controllers on Fedora Linux)
 * supporting standard & Linux non-standard D-Pad axes/hats, Left Analog Stick (with hold repeat),
 * Right Analog Stick scroll (trigger-safe), customizable button bindings, hold-A actions, and live capture.
 */
export function useGamepadNav({
  bindings = DEFAULT_GAMEPAD_BINDINGS,
  captureRawButton = false,
  trackLiveInput = false,
  onRawButtonCaptured,
  onAction,
  onRightStickScroll,
  onConfirmHoldChange,
}: UseGamepadNavOptions) {
  const [connectedGamepad, setConnectedGamepad] = useState<string | null>(null);
  const [detectedGamepadProfile, setDetectedGamepadProfile] =
    useState<ResolvedGamepadMappingProfile | null>(null);
  const [liveInput, setLiveInput] = useState<GamepadLiveInputSnapshot | null>(null);
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const scrollRef = useRef(onRightStickScroll);
  scrollRef.current = onRightStickScroll;
  const holdChangeRef = useRef(onConfirmHoldChange);
  holdChangeRef.current = onConfirmHoldChange;
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const captureModeRef = useRef(captureRawButton);
  captureModeRef.current = captureRawButton;
  const trackLiveInputRef = useRef(trackLiveInput);
  trackLiveInputRef.current = trackLiveInput;
  const lastLiveInputKeyRef = useRef<string>('');
  const onCaptureRef = useRef(onRawButtonCaptured);
  onCaptureRef.current = onRawButtonCaptured;

  useEffect(() => {
    if (!trackLiveInput) {
      lastLiveInputKeyRef.current = '';
      setLiveInput(null);
    }
  }, [trackLiveInput]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }

    let rafId = 0;
    let errorLogged = false;
    const prevPressed = new Set<string>();
    const prevRawButtons = new Set<number>();
    const holdTimestamps = new Map<string, number>();
    const axisCalibration = createGamepadAxisCalibrationState();
    let confirmHeld = false;
    let confirmMode: 'normal' | 'hold-confirm' | 'channel-hold' = 'normal';
    let confirmChannelEl: HTMLElement | null = null;
    let confirmPressedAt = 0;
    let confirmChannelHoldFired = false;
    let electronWindowFocused: boolean | null =
      typeof (window as unknown as { __COUCHCAST_WINDOW_FOCUSED__?: unknown })
        .__COUCHCAST_WINDOW_FOCUSED__ === 'boolean'
        ? Boolean(
            (window as unknown as { __COUCHCAST_WINDOW_FOCUSED__?: boolean })
              .__COUCHCAST_WINDOW_FOCUSED__
          )
        : null;
    let windowFocusedFlag =
      typeof document !== 'undefined' && typeof document.hasFocus === 'function'
        ? document.hasFocus()
        : true;
    let needsFocusResync = false;
    let refocusBlockUntil = 0;

    const isWindowInputActive = (): boolean => {
      const docHasFocus =
        typeof document !== 'undefined' && typeof document.hasFocus === 'function'
          ? document.hasFocus() && windowFocusedFlag
          : windowFocusedFlag;
      const visState =
        typeof document !== 'undefined' && typeof document.visibilityState === 'string'
          ? document.visibilityState
          : 'visible';
      return shouldAcceptGamepadInput({
        documentHasFocus: docHasFocus,
        visibilityState: visState,
        electronWindowFocused,
      });
    };

    const releaseConfirmHold = (dispatchQuickConfirm: boolean) => {
      if (!confirmHeld) return;
      const mode = confirmMode;
      const target = confirmChannelEl;
      const fired = confirmChannelHoldFired;
      confirmHeld = false;
      confirmMode = 'normal';
      confirmChannelEl = null;
      confirmPressedAt = 0;
      confirmChannelHoldFired = false;
      holdChangeRef.current?.(false);
      if (dispatchQuickConfirm && mode === 'channel-hold' && !fired && target) {
        if (document.activeElement === target) {
          actionRef.current('confirm');
        }
      }
    };

    const pauseForUnfocusedWindow = () => {
      needsFocusResync = true;
      refocusBlockUntil = 0;
      holdTimestamps.clear();
      releaseConfirmHold(false);
      if (lastLiveInputKeyRef.current !== '') {
        lastLiveInputKeyRef.current = '';
        setLiveInput(null);
      }
    };

    const latchCurrentInputs = (
      aggregated: ReturnType<typeof extractAggregatedGamepadState>
    ) => {
      prevPressed.clear();
      holdTimestamps.clear();
      prevRawButtons.clear();
      if (aggregated.directions.ArrowUp) prevPressed.add('dir-up');
      if (aggregated.directions.ArrowDown) prevPressed.add('dir-down');
      if (aggregated.directions.ArrowLeft) prevPressed.add('dir-left');
      if (aggregated.directions.ArrowRight) prevPressed.add('dir-right');
      for (const action of DISCRETE_ACTIONS) {
        if (aggregated.buttons[action]) prevPressed.add(`btn-${action}`);
      }
      for (const action of REPEATABLE_BUTTON_ACTIONS) {
        if (aggregated.buttons[action]) prevPressed.add(`btn-${action}`);
      }
      if (aggregated.buttons.confirm) {
        prevPressed.add('btn-confirm-latched');
      }
      for (const btnIdx of aggregated.pressedButtonIndices) {
        prevRawButtons.add(btnIdx);
      }
    };

    const handleWindowBlur = () => {
      windowFocusedFlag = false;
      pauseForUnfocusedWindow();
    };

    const handleWindowFocus = () => {
      windowFocusedFlag = true;
      needsFocusResync = true;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        pauseForUnfocusedWindow();
      } else {
        needsFocusResync = true;
      }
    };

    const handleElectronWindowFocus = (e: Event) => {
      const detail = (e as CustomEvent<{ focused?: boolean }>).detail;
      if (typeof detail?.focused === 'boolean') {
        electronWindowFocused = detail.focused;
        if (!detail.focused) {
          pauseForUnfocusedWindow();
        } else {
          windowFocusedFlag = true;
          needsFocusResync = true;
        }
      }
    };

    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('couchcast:window-focus', handleElectronWindowFocus);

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
      action: GamepadAction,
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
        if (!isWindowInputActive()) {
          pauseForUnfocusedWindow();
          rafId = window.requestAnimationFrame(poll);
          return;
        }

        const pads = navigator.getGamepads();
        const aggregated = extractAggregatedGamepadState(
          pads,
          axisCalibration,
          bindingsRef.current
        );

        if (!aggregated.activeName) {
          prevPressed.clear();
          prevRawButtons.clear();
          holdTimestamps.clear();
          releaseConfirmHold(false);
          setConnectedGamepad((prev) => (prev ? null : prev));
          setDetectedGamepadProfile((prev) => (prev ? null : prev));
          if (lastLiveInputKeyRef.current !== '') {
            lastLiveInputKeyRef.current = '';
            setLiveInput(null);
          }
          rafId = 0;
          return;
        }

        setConnectedGamepad((prev) => (prev === aggregated.activeName ? prev : aggregated.activeName));
        setDetectedGamepadProfile((prev) =>
          prev === aggregated.activeProfile ? prev : aggregated.activeProfile
        );

        // When returning from another app/game, latch any currently held buttons/directions
        // and wait briefly so background controller presses never fire inside CouchCast.
        if (needsFocusResync) {
          needsFocusResync = false;
          refocusBlockUntil = now + REFOCUS_SETTLE_MS;
          latchCurrentInputs(aggregated);
          rafId = window.requestAnimationFrame(poll);
          return;
        }
        if (refocusBlockUntil > 0 && now < refocusBlockUntil) {
          latchCurrentInputs(aggregated);
          rafId = window.requestAnimationFrame(poll);
          return;
        }
        refocusBlockUntil = 0;

        if (trackLiveInputRef.current) {
          const nextKey = serializeLiveInput(aggregated.liveInput);
          if (nextKey !== lastLiveInputKeyRef.current) {
            lastLiveInputKeyRef.current = nextKey;
            setLiveInput(aggregated.liveInput);
          }
        } else if (lastLiveInputKeyRef.current !== '') {
          lastLiveInputKeyRef.current = '';
          setLiveInput(null);
        }

        // Live controller button capture mode for the Settings -> Controller Keybinds menu & Mapping Wizard
        if (captureModeRef.current) {
          releaseConfirmHold(false);

          // Always allow D-Pad / Left Stick directional focus movement inside the mapping wizard
          triggerDirectional('dir-up', 'ArrowUp', aggregated.directions.ArrowUp, now);
          triggerDirectional('dir-down', 'ArrowDown', aggregated.directions.ArrowDown, now);
          triggerDirectional('dir-left', 'ArrowLeft', aggregated.directions.ArrowLeft, now);
          triggerDirectional('dir-right', 'ArrowRight', aggregated.directions.ArrowRight, now);

          const activeEl = document.activeElement as HTMLElement | null;
          const isFocusedWizardControl = Boolean(
            activeEl?.closest('[data-wizard-control="true"]')
          );

          const currentRaw = new Set(aggregated.pressedButtonIndices);
          for (const btnIdx of aggregated.pressedButtonIndices) {
            // Never capture D-Pad buttons 12..15 as action bindings
            if (!prevRawButtons.has(btnIdx) && (btnIdx < 12 || btnIdx > 15)) {
              prevRawButtons.add(btnIdx);
              for (const act of DISCRETE_ACTIONS) {
                prevPressed.add(`btn-${act}`);
              }
              for (const act of REPEATABLE_BUTTON_ACTIONS) {
                prevPressed.add(`btn-${act}`);
              }
              // If user navigated onto a wizard control button (Skip, Back, Clear, Save, Cancel),
              // pressing Confirm / A activates that button instead of assigning it as a keybind.
              const confirmBindIdx = bindingsRef.current.buttons.confirm ?? 0;
              if (
                isFocusedWizardControl &&
                (btnIdx === confirmBindIdx || btnIdx === 0 || aggregated.buttons.confirm)
              ) {
                actionRef.current('confirm');
              } else if (!isFocusedWizardControl) {
                onCaptureRef.current?.(btnIdx);
              }
              break;
            }
          }
          for (const oldIdx of Array.from(prevRawButtons)) {
            if (!currentRaw.has(oldIdx)) {
              prevRawButtons.delete(oldIdx);
            }
          }
          rafId = window.requestAnimationFrame(poll);
          return;
        }

        // Keep prevRawButtons synced while not capturing so entering capture ignores already-held buttons
        prevRawButtons.clear();
        for (const btnIdx of aggregated.pressedButtonIndices) {
          prevRawButtons.add(btnIdx);
        }

        triggerDirectional('dir-up', 'ArrowUp', aggregated.directions.ArrowUp, now);
        triggerDirectional('dir-down', 'ArrowDown', aggregated.directions.ArrowDown, now);
        triggerDirectional('dir-left', 'ArrowLeft', aggregated.directions.ArrowLeft, now);
        triggerDirectional('dir-right', 'ArrowRight', aggregated.directions.ArrowRight, now);

        const isConfirmDown = aggregated.buttons.confirm;
        if (!isConfirmDown) {
          prevPressed.delete('btn-confirm-latched');
        }
        if (isConfirmDown && !confirmHeld && !prevPressed.has('btn-confirm-latched')) {
          const active = document.activeElement as HTMLElement | null;
          confirmHeld = true;
          confirmPressedAt = now;
          confirmChannelHoldFired = false;
          if (active?.dataset.holdConfirm === 'true') {
            confirmMode = 'hold-confirm';
            confirmChannelEl = null;
          } else if (active?.dataset.channelHold === 'true') {
            confirmMode = 'channel-hold';
            confirmChannelEl = active;
          } else {
            confirmMode = 'normal';
            confirmChannelEl = null;
            actionRef.current('confirm');
          }
          holdChangeRef.current?.(true);
        } else if (isConfirmDown && confirmHeld) {
          if (
            confirmMode === 'channel-hold' &&
            !confirmChannelHoldFired &&
            confirmChannelEl &&
            now - confirmPressedAt >= CHANNEL_HOLD_MS
          ) {
            confirmChannelHoldFired = true;
            confirmChannelEl.dispatchEvent(
              new CustomEvent('couchcast:channel-hold', { bubbles: true })
            );
          }
        } else if (!isConfirmDown && confirmHeld) {
          releaseConfirmHold(true);
        }

        for (const action of DISCRETE_ACTIONS) {
          triggerDiscrete(`btn-${action}`, action, aggregated.buttons[action]);
        }
        for (const action of REPEATABLE_BUTTON_ACTIONS) {
          triggerDirectional(`btn-${action}`, action, aggregated.buttons[action], now);
        }

        // Optional button-bound smooth scrolling (e.g. if user binds Scroll Up / Down to buttons)
        let combinedScrollDelta = aggregated.scrollDeltaY;
        if (aggregated.buttons.scrollUp) {
          combinedScrollDelta = -14;
        } else if (aggregated.buttons.scrollDown) {
          combinedScrollDelta = 14;
        }

        if (combinedScrollDelta !== 0 && scrollRef.current) {
          scrollRef.current(combinedScrollDelta);
        }
      } catch (error: unknown) {
        if (!errorLogged) {
          errorLogged = true;
          logOperationError('gamepad.poll', error);
        }
        releaseConfirmHold(false);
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

    const clearPadCalibration = (index?: number) => {
      if (typeof index === 'number') {
        axisCalibration.seenCenteredAxesByPad.delete(index);
        axisCalibration.observedAxesByPad.delete(index);
        axisCalibration.triggerAxesByPad.delete(index);
        axisCalibration.centerIdleStreakByPad?.delete(index);
      }
    };

    const handleConnected = (e: GamepadEvent) => {
      clearPadCalibration(e.gamepad?.index);
      startPolling(e.gamepad?.id || 'Game Controller');
    };

    const handleDisconnected = (e: GamepadEvent) => {
      clearPadCalibration(e.gamepad?.index);
      releaseConfirmHold(false);
      try {
        const remaining = navigator.getGamepads().find(Boolean);
        setConnectedGamepad(remaining ? remaining.id || 'Game Controller' : null);
        if (!remaining) {
          setDetectedGamepadProfile(null);
          lastLiveInputKeyRef.current = '';
          setLiveInput(null);
        }
      } catch {
        setConnectedGamepad(null);
        setDetectedGamepadProfile(null);
        lastLiveInputKeyRef.current = '';
        setLiveInput(null);
      }
    };

    window.addEventListener('gamepadconnected', handleConnected);
    window.addEventListener('gamepaddisconnected', handleDisconnected);

    const checkExistingPads = () => {
      if (rafId) return;
      try {
        const existing = navigator.getGamepads().find(Boolean);
        if (existing) {
          startPolling(existing.id || 'Game Controller');
        }
      } catch (error: unknown) {
        if (!errorLogged) {
          errorLogged = true;
          logOperationError('gamepad.init', error);
        }
      }
    };

    checkExistingPads();
    // Lightweight fallback watcher for Linux/Electron controllers that wake without firing gamepadconnected
    const wakeWatcherId = window.setInterval(checkExistingPads, 1500);

    return () => {
      window.clearInterval(wakeWatcherId);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('couchcast:window-focus', handleElectronWindowFocus);
      window.removeEventListener('gamepadconnected', handleConnected);
      window.removeEventListener('gamepaddisconnected', handleDisconnected);
      releaseConfirmHold(false);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return { connectedGamepad, detectedGamepadProfile, liveInput };
}
