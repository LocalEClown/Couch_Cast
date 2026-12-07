import { useCallback, useEffect, useRef } from 'react';
import { findNextSpatialCandidate, type SpatialDirection } from '../utils/spatialNav';
import { logOperationError } from '../utils/errorLogger';

export interface SpatialNavController {
  moveFocus: (direction: SpatialDirection) => boolean;
  activateFocused: () => boolean;
  focusFirstInScope: (selector?: string) => boolean;
  scrollActiveRegion: (deltaY: number) => void;
}

interface UseSpatialNavigationOptions {
  activeViewKey: string;
  onBeforeMove?: (direction: SpatialDirection) => boolean;
  onBeforeActivate?: () => boolean;
  onBack?: () => void;
  onBumper?: (delta: -1 | 1) => void;
  onToggleChat?: () => void;
  onToggleMute?: () => void;
  onTogglePlay?: () => void;
  onOpenMenu?: () => void;
  onShortcutX?: () => void;
  onShortcutY?: () => void;
}

const CHANNEL_HOLD_MS = 450;

function isInsidePipRegion(el: Element | null): boolean {
  return Boolean(el && el.closest('[data-tv-isolated-region="pip"]'));
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (el.closest('[inert], [aria-hidden="true"]')) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) {
    return false;
  }
  return true;
}

function getActiveScopeRoot(): ParentNode {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(
    isElementVisible
  );
  if (dialogs.length > 0) {
    return dialogs[dialogs.length - 1];
  }
  return document;
}

function getFocusableElements(scope: ParentNode, allowPip = false): HTMLElement[] {
  const nodes = Array.from(scope.querySelectorAll<HTMLElement>('.tv-focusable'));
  return nodes.filter((el) => {
    if (!isElementVisible(el)) return false;
    const inPip = isInsidePipRegion(el);
    return allowPip ? inPip : !inPip;
  });
}

function isTextInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return type !== 'range' && type !== 'checkbox' && type !== 'radio' && type !== 'button' && type !== 'submit';
  }
  return false;
}

function isRangeInput(el: Element | null): el is HTMLInputElement {
  return Boolean(el && el.tagName === 'INPUT' && (el as HTMLInputElement).type.toLowerCase() === 'range');
}

function setRemoteInputMode(active: boolean) {
  try {
    document.documentElement.dataset.inputMode = active ? 'remote' : 'pointer';
  } catch {
    // ignore
  }
}

export function useSpatialNavigation({
  activeViewKey,
  onBeforeMove,
  onBeforeActivate,
  onBack,
  onBumper,
  onToggleChat,
  onToggleMute,
  onTogglePlay,
  onOpenMenu,
  onShortcutX,
  onShortcutY,
}: UseSpatialNavigationOptions): SpatialNavController {
  const handlersRef = useRef({
    onBeforeMove,
    onBeforeActivate,
    onBack,
    onBumper,
    onToggleChat,
    onToggleMute,
    onTogglePlay,
    onOpenMenu,
    onShortcutX,
    onShortcutY,
  });
  handlersRef.current = {
    onBeforeMove,
    onBeforeActivate,
    onBack,
    onBumper,
    onToggleChat,
    onToggleMute,
    onTogglePlay,
    onOpenMenu,
    onShortcutX,
    onShortcutY,
  };

  const focusElement = useCallback((el: HTMLElement | null): boolean => {
    if (!el) return false;
    try {
      setRemoteInputMode(true);
      el.focus({ preventScroll: true });
      el.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
      return true;
    } catch (error: unknown) {
      logOperationError('spatialNav.focusElement', error);
      return false;
    }
  }, []);

  const focusFirstInScope = useCallback(
    (selector?: string): boolean => {
      try {
        const scope = getActiveScopeRoot();
        if (selector) {
          const explicit = scope.querySelector<HTMLElement>(selector);
          if (explicit && isElementVisible(explicit)) {
            return focusElement(explicit);
          }
        }
        const preferred = scope.querySelector<HTMLElement>('[data-tv-autofocus="true"]');
        if (preferred && isElementVisible(preferred) && !isInsidePipRegion(preferred)) {
          return focusElement(preferred);
        }
        const focusables = getFocusableElements(scope, false);
        if (focusables.length > 0) {
          return focusElement(focusables[0]);
        }
      } catch (error: unknown) {
        logOperationError('spatialNav.focusFirst', error);
      }
      return false;
    },
    [focusElement]
  );

  const adjustRangeSlider = useCallback((el: HTMLInputElement, deltaSign: -1 | 1) => {
    const step = Number(el.step) || 5;
    const min = Number(el.min) || 0;
    const max = Number(el.max) || 100;
    const cur = Number(el.value) || 0;
    const nextVal = Math.max(min, Math.min(max, cur + deltaSign * step));
    if (nextVal !== cur) {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;
      nativeSetter?.call(el, String(nextVal));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }, []);

  const moveFocus = useCallback(
    (direction: SpatialDirection): boolean => {
      try {
        setRemoteInputMode(true);
        if (handlersRef.current.onBeforeMove?.(direction)) {
          return true;
        }
        const scope = getActiveScopeRoot();
        const active = document.activeElement as HTMLElement | null;
        const activeInPip = scope === document && isInsidePipRegion(active);
        const focusables = getFocusableElements(scope, activeInPip);
        if (focusables.length === 0) return false;

        if (!active || !focusables.includes(active)) {
          return focusFirstInScope();
        }

        if (isRangeInput(active)) {
          const usesVerticalAdjust = active.dataset.tvRangeKeys === 'vertical';
          if (usesVerticalAdjust && (direction === 'ArrowUp' || direction === 'ArrowDown')) {
            adjustRangeSlider(active, direction === 'ArrowUp' ? 1 : -1);
            return true;
          }
          if (!usesVerticalAdjust && (direction === 'ArrowLeft' || direction === 'ArrowRight')) {
            const min = Number(active.min) || 0;
            const max = Number(active.max) || 100;
            const cur = Number(active.value) || 0;
            const atBoundary =
              (direction === 'ArrowLeft' && cur <= min) ||
              (direction === 'ArrowRight' && cur >= max);
            if (!atBoundary) {
              adjustRangeSlider(active, direction === 'ArrowRight' ? 1 : -1);
              return true;
            }
            // At min/max edge: fall through to spatial navigation so user can escape cleanly
          }
        }

        const currentRect = active.getBoundingClientRect();
        const candidates = focusables
          .filter((el) => el !== active)
          .map((el) => ({ id: el, rect: el.getBoundingClientRect() }));

        const next = findNextSpatialCandidate(currentRect, candidates, direction);
        if (next) {
          return focusElement(next);
        }
        return false;
      } catch (error: unknown) {
        logOperationError('spatialNav.moveFocus', error, { direction });
        return false;
      }
    },
    [adjustRangeSlider, focusElement, focusFirstInScope]
  );

  const activateFocused = useCallback((): boolean => {
    try {
      setRemoteInputMode(true);
      if (handlersRef.current.onBeforeActivate?.()) {
        return true;
      }
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) {
        focusFirstInScope();
        return false;
      }
      if (active.dataset.holdConfirm === 'true') {
        return true;
      }
      if (isTextInput(active)) {
        const form = active.closest('form');
        if (form) {
          form.requestSubmit();
          return true;
        }
      }
      active.click();
      return true;
    } catch (error: unknown) {
      logOperationError('spatialNav.activateFocused', error);
      return false;
    }
  }, [focusFirstInScope]);

  const scrollActiveRegion = useCallback((deltaY: number) => {
    try {
      const chatList = document.querySelector<HTMLElement>('[data-testid="chat-message-list"]');
      if (chatList && isElementVisible(chatList)) {
        if (deltaY < 0) {
          chatList.dataset.userScrollIntentUntil = String(Date.now() + 750);
        }
        chatList.scrollTop += deltaY;
        chatList.dispatchEvent(new Event('scroll', { bubbles: true }));
        return;
      }
      window.scrollBy({ top: deltaY, behavior: 'auto' });
    } catch (error: unknown) {
      logOperationError('spatialNav.scrollRegion', error);
    }
  }, []);

  // Automatically restore clear 10-foot focus when switching top-level views
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      const inRemoteMode = document.documentElement.dataset.inputMode === 'remote';
      if (inRemoteMode || !active || active === document.body) {
        const scope = getActiveScopeRoot();
        const preferred = scope.querySelector<HTMLElement>('[data-tv-autofocus="true"]');
        if (preferred && isElementVisible(preferred)) {
          preferred.focus({ preventScroll: true });
        }
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [activeViewKey]);

  // Pointer movement clears remote-mode focus amplification cleanly
  useEffect(() => {
    let lastX = 0;
    let lastY = 0;
    const onPointerMove = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - lastX, e.clientY - lastY) > 14) {
        lastX = e.clientX;
        lastY = e.clientY;
        setRemoteInputMode(false);
      }
    };
    window.addEventListener('mousemove', onPointerMove, { passive: true });
    return () => window.removeEventListener('mousemove', onPointerMove);
  }, []);

  // Global Keyboard & TV Remote D-Pad listener
  useEffect(() => {
    let channelHoldTimer: number | null = null;
    let channelHoldTarget: HTMLElement | null = null;
    let channelHoldTriggered = false;
    let confirmHoldActive = false;

    const clearChannelHold = () => {
      if (channelHoldTimer !== null) {
        window.clearTimeout(channelHoldTimer);
        channelHoldTimer = null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      try {
        if (e.metaKey || e.ctrlKey || e.altKey) return;

        const active = document.activeElement as HTMLElement | null;
        const inTextInput = isTextInput(active);

        // Allow typing & caret movement inside text inputs, while letting
        // ArrowUp/ArrowDown, Escape, and boundary ArrowLeft/ArrowRight escape cleanly!
        if (inTextInput) {
          if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') {
            e.preventDefault();
            active.blur();
            setRemoteInputMode(true);
            return;
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            moveFocus(e.key);
            return;
          }
          if (e.key === 'ArrowLeft') {
            const start = active.selectionStart ?? 0;
            const end = active.selectionEnd ?? 0;
            if (start === 0 && end === 0) {
              e.preventDefault();
              moveFocus('ArrowLeft');
            }
            return;
          }
          if (e.key === 'PageUp' || e.key === 'ChannelUp') {
            e.preventDefault();
            setRemoteInputMode(true);
            handlersRef.current.onBumper?.(-1);
            return;
          }
          if (e.key === 'PageDown' || e.key === 'ChannelDown') {
            e.preventDefault();
            setRemoteInputMode(true);
            handlersRef.current.onBumper?.(1);
            return;
          }
          if (e.key === 'ArrowRight') {
            const len = active.value.length;
            const start = active.selectionStart ?? len;
            const end = active.selectionEnd ?? len;
            if (start === len && end === len) {
              e.preventDefault();
              moveFocus('ArrowRight');
            }
            return;
          }
          return;
        }

        if (
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight'
        ) {
          e.preventDefault();
          moveFocus(e.key);
          return;
        }

        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Select' || e.key === 'NumpadEnter') {
          if (handlersRef.current.onBeforeActivate?.()) {
            e.preventDefault();
            return;
          }

          if (active?.dataset.holdConfirm === 'true') {
            e.preventDefault();
            if (!e.repeat && !confirmHoldActive) {
              confirmHoldActive = true;
              window.dispatchEvent(new CustomEvent('couchcast:hold-start'));
            }
            return;
          }

          if (active?.dataset.channelHold === 'true') {
            e.preventDefault();
            if (!e.repeat) {
              clearChannelHold();
              channelHoldTarget = active;
              channelHoldTriggered = false;
              channelHoldTimer = window.setTimeout(() => {
                channelHoldTriggered = true;
                channelHoldTimer = null;
                channelHoldTarget?.dispatchEvent(
                  new CustomEvent('couchcast:channel-hold', { bubbles: true })
                );
              }, CHANNEL_HOLD_MS);
            }
            return;
          }
        }

        if (e.key === 'Enter') {
          if (active && active.tagName === 'INPUT' && (active as HTMLInputElement).type === 'checkbox') {
            e.preventDefault();
            activateFocused();
            return;
          }
        }

        if (e.key === ' ' && active && active.tagName === 'A') {
          e.preventDefault();
          activateFocused();
          return;
        }

        if (e.key === 'Select' || e.key === 'NumpadEnter') {
          e.preventDefault();
          activateFocused();
          return;
        }

        if (
          e.key === 'Escape' ||
          e.key === 'Backspace' ||
          e.key === 'GoBack' ||
          e.key === 'BrowserBack'
        ) {
          e.preventDefault();
          setRemoteInputMode(true);
          handlersRef.current.onBack?.();
          return;
        }

        if (e.key === 'PageUp' || e.key === 'ChannelUp' || e.key === '[') {
          e.preventDefault();
          setRemoteInputMode(true);
          handlersRef.current.onBumper?.(-1);
          return;
        }

        if (e.key === 'PageDown' || e.key === 'ChannelDown' || e.key === ']') {
          e.preventDefault();
          setRemoteInputMode(true);
          handlersRef.current.onBumper?.(1);
          return;
        }

        if (e.key.toLowerCase() === 'x') {
          e.preventDefault();
          setRemoteInputMode(true);
          handlersRef.current.onShortcutX?.();
          return;
        }

        if (e.key.toLowerCase() === 'y') {
          e.preventDefault();
          setRemoteInputMode(true);
          handlersRef.current.onShortcutY?.();
          return;
        }

        if (e.key === 'MediaPlayPause' || e.key === 'MediaPlay' || e.key === 'MediaPause') {
          e.preventDefault();
          handlersRef.current.onTogglePlay?.();
          return;
        }

        if (e.key === 'AudioVolumeMute') {
          e.preventDefault();
          handlersRef.current.onToggleMute?.();
        }
      } catch (error: unknown) {
        logOperationError('spatialNav.keydown', error, { key: e.key });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      try {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Select' || e.key === 'NumpadEnter') {
          if (confirmHoldActive) {
            confirmHoldActive = false;
            window.dispatchEvent(new CustomEvent('couchcast:hold-end'));
          }
          if (channelHoldTarget) {
            const target = channelHoldTarget;
            const fired = channelHoldTriggered;
            clearChannelHold();
            channelHoldTarget = null;
            channelHoldTriggered = false;
            if (!fired && document.activeElement === target) {
              target.click();
            }
          }
        }
      } catch (error: unknown) {
        logOperationError('spatialNav.keyup', error, { key: e.key });
      }
    };

    const onBlur = () => {
      clearChannelHold();
      channelHoldTarget = null;
      channelHoldTriggered = false;
      if (confirmHoldActive) {
        confirmHoldActive = false;
        window.dispatchEvent(new CustomEvent('couchcast:hold-end'));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      clearChannelHold();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [activateFocused, moveFocus]);

  return {
    moveFocus,
    activateFocused,
    focusFirstInScope,
    scrollActiveRegion,
  };
}
