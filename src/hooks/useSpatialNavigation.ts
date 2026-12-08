import { useCallback, useEffect, useRef } from 'react';
import {
  findCrossZoneCandidate,
  findNextSpatialCandidate,
  type SpatialDirection,
} from '../utils/spatialNav';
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

type PageZone = 'header' | 'sidebar' | 'settings-nav' | 'main' | 'other';

function getElementPageZone(el: HTMLElement): PageZone {
  if (el.closest('header')) return 'header';
  if (el.closest('[data-testid="channel-sidebar"]')) return 'sidebar';
  if (el.closest('nav[aria-label="Settings categories"]')) return 'settings-nav';
  if (el.closest('main')) return 'main';
  return 'other';
}

function getPrimarySidebarEntries(sidebarEls: HTMLElement[]): HTMLElement[] {
  const primaries = sidebarEls.filter((el) => {
    const li = el.closest('li');
    if (!li) return true;
    const firstInRow = li.querySelector<HTMLElement>('.tv-focusable');
    return !firstInRow || firstInRow === el;
  });
  return primaries.length > 0 ? primaries : sidebarEls;
}

function getTopSidebarChannelTarget(sidebarEls: HTMLElement[]): HTMLElement | null {
  if (sidebarEls.length === 0) return null;
  const pinnedChannel = sidebarEls.find((el) =>
    Boolean(el.closest('[data-testid="sidebar-pinned-section"]') && el.hasAttribute('data-channel-login'))
  );
  if (pinnedChannel) return pinnedChannel;

  const firstChannel = sidebarEls.find((el) => el.hasAttribute('data-channel-login'));
  if (firstChannel) return firstChannel;

  const primaries = getPrimarySidebarEntries(sidebarEls);
  return primaries[0] ?? sidebarEls[0] ?? null;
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
  const lastFocusedRef = useRef<{
    el: HTMLElement | null;
    testId: string | null;
    zone: PageZone;
    rect: DOMRect | null;
  }>({
    el: null,
    testId: null,
    zone: 'other',
    rect: null,
  });

  // Track last focused .tv-focusable so if a button temporarily blurs/swaps on click,
  // focus stays anchored where the user was instead of jumping back to the left tabs.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.classList?.contains('tv-focusable')) return;
      lastFocusedRef.current = {
        el: target,
        testId: target.getAttribute('data-testid'),
        zone: getElementPageZone(target),
        rect: target.getBoundingClientRect(),
      };
    };
    document.addEventListener('focusin', onFocusIn, true);
    return () => document.removeEventListener('focusin', onFocusIn, true);
  }, []);

  const focusElement = useCallback((el: HTMLElement | null): boolean => {
    if (!el) return false;
    try {
      setRemoteInputMode(true);
      el.focus({ preventScroll: true });
      const insidePlayerStage = Boolean(el.closest('[data-testid="player-stage"]'));
      const insideScrollableSubPane = Boolean(
        el.closest('.tv-scroll, [data-testid="channel-sidebar"]')
      );
      if (!insidePlayerStage || insideScrollableSubPane) {
        el.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
      }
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

        let resolvedActive = active;
        if (!resolvedActive || !focusables.includes(resolvedActive)) {
          const last = lastFocusedRef.current;
          const bySameEl = last.el && focusables.includes(last.el) ? last.el : null;
          const byTestId =
            !bySameEl && last.testId
              ? focusables.find((el) => el.getAttribute('data-testid') === last.testId) ?? null
              : null;
          const recovered = bySameEl ?? byTestId;
          if (recovered) {
            resolvedActive = recovered;
          } else if (last.rect) {
            const sameZonePool = focusables.filter((el) => getElementPageZone(el) === last.zone);
            const fallbackPool = sameZonePool.length > 0 ? sameZonePool : focusables;
            const nearest =
              findNextSpatialCandidate(
                last.rect,
                fallbackPool.map((el) => ({ id: el, rect: el.getBoundingClientRect() })),
                direction
              ) ?? fallbackPool[0];
            if (nearest) {
              return focusElement(nearest);
            }
          } else {
            return focusFirstInScope();
          }
        }

        if (!resolvedActive) {
          return focusFirstInScope();
        }
        const currentActive: HTMLElement = resolvedActive;

        if (isRangeInput(currentActive)) {
          const usesVerticalAdjust = currentActive.dataset.tvRangeKeys === 'vertical';
          if (usesVerticalAdjust && (direction === 'ArrowUp' || direction === 'ArrowDown')) {
            adjustRangeSlider(currentActive, direction === 'ArrowUp' ? 1 : -1);
            return true;
          }
          if (!usesVerticalAdjust && (direction === 'ArrowLeft' || direction === 'ArrowRight')) {
            const min = Number(currentActive.min) || 0;
            const max = Number(currentActive.max) || 100;
            const cur = Number(currentActive.value) || 0;
            const atBoundary =
              (direction === 'ArrowLeft' && cur <= min) ||
              (direction === 'ArrowRight' && cur >= max);
            if (!atBoundary) {
              adjustRangeSlider(currentActive, direction === 'ArrowRight' ? 1 : -1);
              return true;
            }
            // At min/max edge: fall through to spatial navigation so user can escape cleanly
          }
        }

        const currentRect = currentActive.getBoundingClientRect();
        const toCandidates = (els: HTMLElement[]) =>
          els
            .filter((el) => el !== currentActive)
            .map((el) => ({ id: el, rect: el.getBoundingClientRect() }));

        // Zone-aware navigation in the primary document shell (Header | Sidebar | Settings Rail | Main)
        if (
          scope === document &&
          !activeInPip &&
          !currentActive.closest('[data-testid="player-stage"]')
        ) {
          const zone = getElementPageZone(currentActive);
          if (zone !== 'other') {
            const byZone: Record<PageZone, HTMLElement[]> = {
              header: [],
              sidebar: [],
              'settings-nav': [],
              main: [],
              other: [],
            };
            for (const el of focusables) {
              byZone[getElementPageZone(el)].push(el);
            }

            if (zone === 'header') {
              if (direction === 'ArrowLeft' || direction === 'ArrowRight') {
                const nextInHeader = findNextSpatialCandidate(
                  currentRect,
                  toCandidates(byZone.header),
                  direction
                );
                if (nextInHeader) {
                  return focusElement(nextInHeader);
                }
                if (direction === 'ArrowLeft' && byZone.sidebar.length > 0) {
                  const topChannel = getTopSidebarChannelTarget(byZone.sidebar);
                  if (topChannel) {
                    return focusElement(topChannel);
                  }
                }
                return false;
              }
              if (direction === 'ArrowUp') {
                return false;
              }
              if (direction === 'ArrowDown') {
                if (currentActive.closest('nav[aria-label="Primary navigation"]')) {
                  const activeSettingsCat = byZone['settings-nav'].find(
                    (el) => el.getAttribute('aria-current') === 'page'
                  );
                  if (activeSettingsCat) return focusElement(activeSettingsCat);
                  const preferredMain = byZone.main.find(
                    (el) => el.dataset.tvAutofocus === 'true'
                  );
                  if (preferredMain) return focusElement(preferredMain);
                }
                const belowPool =
                  byZone['settings-nav'].length > 0
                    ? [...byZone['settings-nav'], ...byZone.main]
                    : byZone.main.length > 0
                      ? byZone.main
                      : byZone.sidebar;
                const nextBelow = findCrossZoneCandidate(
                  currentRect,
                  toCandidates(belowPool),
                  'ArrowDown'
                );
                return nextBelow ? focusElement(nextBelow) : false;
              }
            }

            if (zone === 'sidebar') {
              const withinSidebar = findNextSpatialCandidate(
                currentRect,
                toCandidates(byZone.sidebar),
                direction
              );
              if (withinSidebar) {
                return focusElement(withinSidebar);
              }
              if (direction === 'ArrowUp' && byZone.header.length > 0) {
                const headerTarget = findCrossZoneCandidate(
                  currentRect,
                  toCandidates(byZone.header),
                  'ArrowUp'
                );
                return headerTarget ? focusElement(headerTarget) : false;
              }
              if (direction === 'ArrowRight') {
                if (byZone['settings-nav'].length > 0) {
                  const activeCat = byZone['settings-nav'].find(
                    (el) => el.getAttribute('aria-current') === 'page'
                  );
                  if (activeCat) return focusElement(activeCat);
                  const railTarget = findCrossZoneCandidate(
                    currentRect,
                    toCandidates(byZone['settings-nav']),
                    'ArrowRight'
                  );
                  return railTarget ? focusElement(railTarget) : false;
                }
                const rightTarget = findCrossZoneCandidate(
                  currentRect,
                  toCandidates(byZone.main),
                  'ArrowRight'
                );
                return rightTarget ? focusElement(rightTarget) : false;
              }
              return false;
            }

            if (zone === 'settings-nav') {
              if (direction === 'ArrowUp' || direction === 'ArrowDown') {
                const withinRail = findNextSpatialCandidate(
                  currentRect,
                  toCandidates(byZone['settings-nav']),
                  direction
                );
                if (withinRail) return focusElement(withinRail);
                if (direction === 'ArrowUp' && byZone.header.length > 0) {
                  const headerTarget = findCrossZoneCandidate(
                    currentRect,
                    toCandidates(byZone.header),
                    'ArrowUp'
                  );
                  return headerTarget ? focusElement(headerTarget) : false;
                }
                return false;
              }
              if (direction === 'ArrowLeft' && byZone.sidebar.length > 0) {
                const leftTarget = findCrossZoneCandidate(
                  currentRect,
                  toCandidates(getPrimarySidebarEntries(byZone.sidebar)),
                  'ArrowLeft'
                );
                return leftTarget ? focusElement(leftTarget) : false;
              }
              if (direction === 'ArrowRight' && byZone.main.length > 0) {
                const rightTarget = findCrossZoneCandidate(
                  currentRect,
                  toCandidates(byZone.main),
                  'ArrowRight'
                );
                return rightTarget ? focusElement(rightTarget) : false;
              }
              return false;
            }

            if (zone === 'main') {
              const columnEl = currentActive.closest<HTMLElement>('[data-tv-column]');
              const columnsWrap = columnEl?.closest<HTMLElement>('[data-tv-columns="true"]');

              if (columnEl && columnsWrap) {
                const colItems = byZone.main.filter((el) => columnEl.contains(el));
                const withinCol = findNextSpatialCandidate(
                  currentRect,
                  toCandidates(colItems),
                  direction
                );
                if (withinCol) {
                  return focusElement(withinCol);
                }

                if (direction === 'ArrowLeft' || direction === 'ArrowRight') {
                  const allColumns = Array.from(
                    columnsWrap.querySelectorAll<HTMLElement>('[data-tv-column]')
                  ).filter((c) => c.getBoundingClientRect().width > 0);
                  const colRect = columnEl.getBoundingClientRect();
                  // Only treat columns as side-by-side when they actually overlap vertically
                  const sideColumns = allColumns.filter((c) => {
                    if (c === columnEl) return false;
                    const r = c.getBoundingClientRect();
                    const yOv = Math.min(colRect.bottom, r.bottom) - Math.max(colRect.top, r.top);
                    if (yOv <= 0) return false;
                    return direction === 'ArrowRight'
                      ? r.left >= colRect.right - 8
                      : r.right <= colRect.left + 8;
                  });
                  if (sideColumns.length > 0) {
                    const sideItems = byZone.main.filter((el) =>
                      sideColumns.some((c) => c.contains(el))
                    );
                    const nextColItem = findCrossZoneCandidate(
                      currentRect,
                      toCandidates(sideItems),
                      direction
                    );
                    if (nextColItem) {
                      return focusElement(nextColItem);
                    }
                  }
                }
              } else {
                const withinMain = findNextSpatialCandidate(
                  currentRect,
                  toCandidates(byZone.main),
                  direction
                );
                if (withinMain) {
                  return focusElement(withinMain);
                }
              }

              if (direction === 'ArrowUp' && byZone.header.length > 0) {
                const headerTarget = findCrossZoneCandidate(
                  currentRect,
                  toCandidates(byZone.header),
                  'ArrowUp'
                );
                return headerTarget ? focusElement(headerTarget) : false;
              }
              if (direction === 'ArrowLeft') {
                if (byZone['settings-nav'].length > 0) {
                  const activeCat = byZone['settings-nav'].find(
                    (el) => el.getAttribute('aria-current') === 'page'
                  );
                  if (activeCat) return focusElement(activeCat);
                  const railTarget = findCrossZoneCandidate(
                    currentRect,
                    toCandidates(byZone['settings-nav']),
                    'ArrowLeft'
                  );
                  return railTarget ? focusElement(railTarget) : false;
                }
                if (byZone.sidebar.length > 0) {
                  const sidebarTarget = findCrossZoneCandidate(
                    currentRect,
                    toCandidates(getPrimarySidebarEntries(byZone.sidebar)),
                    'ArrowLeft'
                  );
                  return sidebarTarget ? focusElement(sidebarTarget) : false;
                }
              }
              return false;
            }
          }
        }

        const candidates = toCandidates(focusables);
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
        const maxScrollTop = Math.max(0, chatList.scrollHeight - chatList.clientHeight);
        const nextTop = Math.max(0, Math.min(maxScrollTop, chatList.scrollTop + deltaY));
        if (nextTop !== chatList.scrollTop) {
          chatList.scrollTop = nextTop;
          chatList.dispatchEvent(new Event('scroll', { bubbles: true }));
        }
        return;
      }
      const fullscreenStage = document.querySelector<HTMLElement>(
        '[data-testid="player-stage"][data-player-mode="fullscreen"]'
      );
      if (fullscreenStage && isElementVisible(fullscreenStage)) {
        // Never scroll the hidden background document while watching fullscreen
        return;
      }
      window.scrollBy({ top: deltaY, behavior: 'auto' });
    } catch (error: unknown) {
      logOperationError('spatialNav.scrollRegion', error);
    }
  }, []);

  // Automatically restore clear 10-foot focus when switching top-level views
  useEffect(() => {
    lastFocusedRef.current = { el: null, testId: null, zone: 'other', rect: null };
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
