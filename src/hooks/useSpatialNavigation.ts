import { useCallback, useEffect, useRef } from 'react';
import {
  computeContainerScrollDelta,
  computeSafeScrollDelta,
  computeZoneFallbackOrder,
  findColumnTransitionCandidate,
  findCrossZoneCandidate,
  findNextSpatialCandidate,
  findTopMostCandidate,
  resolvePlayerNavIntent,
  selectFocusFallbackCandidate,
  type FocusAnchorSnapshot,
  type FocusFallbackCandidate,
  type PageZone,
  type RectLike,
  type SpatialDirection,
  type ZoneLayoutSummary,
} from '../utils/spatialNav';
import { resolveKeyboardVolumeDirection } from '../utils/gamepadBindings';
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
  onVolumeStep?: (direction: 1 | -1) => void;
  onOpenMenu?: () => void;
  onShortcutX?: () => void;
  onShortcutY?: () => void;
}

const CHANNEL_HOLD_MS = 450;

function isInsidePipRegion(el: Element | null): boolean {
  return Boolean(el && el.closest('[data-tv-isolated-region="pip"]'));
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (el.closest('[inert], [aria-hidden="true"]')) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;

  const ownStyle = window.getComputedStyle(el);
  if (
    ownStyle.visibility === 'hidden' ||
    ownStyle.display === 'none' ||
    Number(ownStyle.opacity) === 0 ||
    ownStyle.pointerEvents === 'none'
  ) {
    return false;
  }

  let parent: HTMLElement | null = el.parentElement;
  while (parent && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      Number(style.opacity) === 0
    ) {
      return false;
    }
    parent = parent.parentElement;
  }

  return true;
}

function getVisibleScopes(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], [data-tv-scope="true"]')
  ).filter((el) => isElementVisible(el));
}

function getActiveScopeRoot(): ParentNode {
  const scopes = getVisibleScopes();
  if (scopes.length > 0) {
    return scopes[scopes.length - 1];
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

function getElementPageZone(el: HTMLElement): PageZone {
  if (isInsidePipRegion(el)) return 'pip';
  if (el.closest('[data-testid="update-restart-banner"]')) return 'top-banner';
  if (el.closest('[data-testid="pinned-live-pill-wrapper"]')) return 'floating-pill';
  if (el.closest('header')) return 'header';
  if (el.closest('[data-testid="channel-sidebar"]')) return 'sidebar';
  if (
    el.closest(
      'nav[aria-label="Settings categories"], nav[aria-label="Settings quick jump"]'
    )
  ) {
    return 'settings-nav';
  }
  if (el.closest('main')) return 'main';
  return 'other';
}

function getElementGroupId(el: HTMLElement): { groupId: string | null; indexInGroup: number } {
  const groupEl = el.closest<HTMLElement>(
    [
      '[data-tv-group]',
      '[data-browse-login]',
      '[data-followed-login]',
      '[data-search-login]',
      '[data-testid="sidebar-pinned-section"]',
      '[data-testid="sidebar-followed-section"]',
      '[data-testid="sidebar-suggestions-section"]',
      '[data-testid="settings-updates-section"]',
      'form',
      'article',
      'li',
      'section',
    ].join(', ')
  );
  if (!groupEl) return { groupId: null, indexInGroup: 0 };

  const groupId =
    groupEl.getAttribute('data-tv-group') ??
    (groupEl.getAttribute('data-browse-login')
      ? `browse:${groupEl.getAttribute('data-browse-login')}`
      : null) ??
    (groupEl.getAttribute('data-followed-login')
      ? `followed:${groupEl.getAttribute('data-followed-login')}`
      : null) ??
    (groupEl.getAttribute('data-search-login')
      ? `search:${groupEl.getAttribute('data-search-login')}`
      : null) ??
    groupEl.getAttribute('data-testid') ??
    groupEl.getAttribute('id') ??
    groupEl.getAttribute('aria-label') ??
    groupEl.tagName.toLowerCase();

  const members = Array.from(groupEl.querySelectorAll<HTMLElement>('.tv-focusable')).filter(
    isElementVisible
  );
  const idx = members.indexOf(el);
  return {
    groupId,
    indexInGroup: idx >= 0 ? idx : 0,
  };
}

function captureAnchor(el: HTMLElement): FocusAnchorSnapshot {
  const { groupId, indexInGroup } = getElementGroupId(el);
  const rect = el.getBoundingClientRect();
  return {
    focusKey: el.getAttribute('data-tv-focus-key'),
    testId: el.getAttribute('data-testid'),
    fallbackKey: el.getAttribute('data-tv-focus-fallback'),
    groupId,
    indexInGroup,
    zone: getElementPageZone(el),
    rect: {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    },
  };
}

function toBoundingRect(els: HTMLElement[]): RectLike | null {
  if (els.length === 0) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  if (!Number.isFinite(left)) return null;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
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
    Boolean(
      el.closest('[data-testid="sidebar-pinned-section"]') &&
        el.hasAttribute('data-channel-login')
    )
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
    return (
      type !== 'range' &&
      type !== 'checkbox' &&
      type !== 'radio' &&
      type !== 'button' &&
      type !== 'submit'
    );
  }
  return false;
}

function isRangeInput(el: Element | null): el is HTMLInputElement {
  return Boolean(
    el && el.tagName === 'INPUT' && (el as HTMLInputElement).type.toLowerCase() === 'range'
  );
}

function setRangeEditingState(el: HTMLInputElement, editing: boolean): void {
  el.dataset.tvRangeEditing = editing ? 'true' : 'false';
  el.dispatchEvent(
    new CustomEvent('couchcast:range-editing-change', {
      detail: { editing },
      bubbles: true,
    })
  );
}

function setRemoteInputMode(active: boolean) {
  try {
    document.documentElement.dataset.inputMode = active ? 'remote' : 'pointer';
  } catch {
    // ignore
  }
}

let activeWindowScrollRaf = 0;
let activeWindowScrollTargetY: number | null = null;

function smoothSlideWindowScrollBy(deltaY: number): void {
  if (typeof window === 'undefined' || deltaY === 0) return;

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReducedMotion) {
    window.scrollBy({ top: deltaY, behavior: 'auto' });
    return;
  }

  const maxScrollY = Math.max(
    0,
    document.documentElement.scrollHeight - window.innerHeight
  );
  const startY = window.scrollY;
  const baseY = activeWindowScrollTargetY !== null ? activeWindowScrollTargetY : startY;
  const targetY = Math.max(0, Math.min(maxScrollY, Math.round(baseY + deltaY)));
  activeWindowScrollTargetY = targetY;

  if (activeWindowScrollRaf) {
    window.cancelAnimationFrame(activeWindowScrollRaf);
    activeWindowScrollRaf = 0;
  }

  const distance = targetY - startY;
  if (Math.abs(distance) <= 1) {
    window.scrollTo({ top: targetY, behavior: 'auto' });
    activeWindowScrollTargetY = null;
    return;
  }

  const durationMs = 165;
  const startedAt = performance.now();

  const step = (now: number) => {
    const t = Math.min(1, (now - startedAt) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    const nextY = Math.round(startY + distance * eased);
    window.scrollTo({ top: nextY, behavior: 'auto' });
    if (t < 1) {
      activeWindowScrollRaf = window.requestAnimationFrame(step);
    } else {
      activeWindowScrollRaf = 0;
      activeWindowScrollTargetY = null;
    }
  };

  activeWindowScrollRaf = window.requestAnimationFrame(step);
}

function isPipMoveModeActive(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.querySelector('[data-testid="mini-player-pip"][data-pip-move-mode="true"]')
  );
}

function scrollElementIntoSafeView(el: HTMLElement): void {
  const insidePlayerStage = Boolean(el.closest('[data-testid="player-stage"]'));
  const insideDialog = Boolean(el.closest('[role="dialog"], [data-tv-scope="true"]'));

  // 1. Scroll any enclosing `.tv-scroll` container(s) cleanly without moving the page
  let ancestor: HTMLElement | null = el.parentElement;
  let scrolledSubContainer = false;
  while (ancestor && ancestor !== document.body) {
    const style = window.getComputedStyle(ancestor);
    const overflowY = style.overflowY;
    const overflowX = style.overflowX;
    const canScrollY =
      (overflowY === 'auto' || overflowY === 'scroll') &&
      ancestor.scrollHeight > ancestor.clientHeight + 2;
    const canScrollX =
      (overflowX === 'auto' || overflowX === 'scroll') &&
      ancestor.scrollWidth > ancestor.clientWidth + 2;

    if (canScrollY || canScrollX) {
      const elRect = el.getBoundingClientRect();
      const boxRect = ancestor.getBoundingClientRect();
      if (canScrollY) {
        const dy = computeContainerScrollDelta({
          targetTop: elRect.top,
          targetBottom: elRect.bottom,
          containerTop: boxRect.top,
          containerBottom: boxRect.bottom,
          padding: 12,
        });
        if (dy !== 0) {
          ancestor.scrollTop += dy;
        }
      }
      if (canScrollX) {
        const dx = computeContainerScrollDelta({
          targetTop: elRect.left,
          targetBottom: elRect.right,
          containerTop: boxRect.left,
          containerBottom: boxRect.right,
          padding: 12,
        });
        if (dx !== 0) {
          ancestor.scrollLeft += dx;
        }
      }
      scrolledSubContainer = true;
    }
    ancestor = ancestor.parentElement;
  }

  // Never scroll the outer window for player stage elements, modal dialogs, or desktop sticky sidebars
  if (insidePlayerStage || insideDialog) return;
  const insideStickyRail = Boolean(
    el.closest(
      '[data-testid="channel-sidebar"], nav[aria-label="Settings categories"], nav[aria-label="Settings quick jump"]'
    )
  );
  if (insideStickyRail && (scrolledSubContainer || window.innerWidth >= 1024)) {
    return;
  }

  // 2. For main document content, scroll window keeping clearance below sticky top chrome
  const stickyEl =
    document.querySelector<HTMLElement>('[data-testid="app-sticky-chrome"]') ??
    document.querySelector<HTMLElement>('header');
  const stickyRect = stickyEl?.getBoundingClientRect();
  const stickyBottom =
    stickyRect && stickyRect.height > 0 && stickyRect.bottom > 0 && stickyRect.top <= 4
      ? stickyRect.bottom
      : 0;

  // When focusing an element inside the top sticky header chrome, scroll window back to the very top
  if (stickyEl && stickyEl.contains(el)) {
    if (window.scrollY > 0) {
      smoothSlideWindowScrollBy(-window.scrollY);
    }
    return;
  }

  const targetRect = el.getBoundingClientRect();
  const docTop = targetRect.top + window.scrollY;

  // When focusing a top-row card or featured banner near the top of <main>, scroll all the way to 0 so the full preview & heading are visible
  if (window.scrollY > 0 && docTop <= 360) {
    smoothSlideWindowScrollBy(-window.scrollY);
    return;
  }

  const deltaY = computeSafeScrollDelta({
    targetTop: targetRect.top,
    targetBottom: targetRect.bottom,
    viewportHeight: window.innerHeight,
    stickyTopBottom: stickyBottom,
    topPadding: 20,
    bottomPadding: 24,
  });

  if (deltaY !== 0) {
    if (deltaY < 0 && window.scrollY + deltaY <= 180) {
      smoothSlideWindowScrollBy(-window.scrollY);
    } else {
      smoothSlideWindowScrollBy(deltaY);
    }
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
  onVolumeStep,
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
    onVolumeStep,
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
    onVolumeStep,
    onOpenMenu,
    onShortcutX,
    onShortcutY,
  };

  const lastFocusedRef = useRef<{
    el: HTMLElement | null;
    anchor: FocusAnchorSnapshot;
    scopeRoot: ParentNode;
  }>({
    el: null,
    anchor: { zone: 'other' },
    scopeRoot: typeof document !== 'undefined' ? document : ({} as ParentNode),
  });

  const scopeStackRef = useRef<
    Array<{
      scopeEl: HTMLElement;
      openerEl: HTMLElement | null;
      openerAnchor: FocusAnchorSnapshot | null;
    }>
  >([]);

  const lastBackgroundPointerDownRef = useRef<number>(0);
  const viewKeyRef = useRef<string>(activeViewKey);
  const isViewSwitchingRef = useRef<boolean>(false);

  const focusElement = useCallback(
    (el: HTMLElement | null, setRemote = true): boolean => {
      if (!el || !isElementVisible(el)) return false;
      try {
        if (setRemote) {
          setRemoteInputMode(true);
        }
        el.focus({ preventScroll: true });
        scrollElementIntoSafeView(el);
        return true;
      } catch (error: unknown) {
        logOperationError('spatialNav.focusElement', error);
        return false;
      }
    },
    []
  );

  const recoverFocusFromAnchor = useCallback(
    (anchor: FocusAnchorSnapshot | null, scope: ParentNode): boolean => {
      const focusables = getFocusableElements(scope, false);
      if (focusables.length === 0) return false;
      if (!anchor) return false;

      const candidates: Array<FocusFallbackCandidate<HTMLElement>> = focusables.map((el) => {
        const { groupId } = getElementGroupId(el);
        return {
          id: el,
          focusKey: el.getAttribute('data-tv-focus-key'),
          testId: el.getAttribute('data-testid'),
          groupId,
          zone: getElementPageZone(el),
          rect: el.getBoundingClientRect(),
        };
      });

      const best = selectFocusFallbackCandidate(anchor, candidates);
      if (!best) return false;
      return focusElement(best, document.documentElement.dataset.inputMode === 'remote');
    },
    [focusElement]
  );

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

  // Track last focused .tv-focusable + background clicks for surgical focus continuity
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.classList?.contains('tv-focusable')) return;
      lastFocusedRef.current = {
        el: target,
        anchor: captureAnchor(target),
        scopeRoot: getActiveScopeRoot(),
      };
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.tv-focusable, a, button, input, select, textarea, label')) {
        lastBackgroundPointerDownRef.current = Date.now();
      }
    };

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);

  // Reconcile Scope Stack (dialogs + inline popovers) and preserve focus continuity when buttons swap/unmount
  useEffect(() => {
    let rafId = 0;

    const reconcileScopesAndFocus = () => {
      rafId = 0;
      const visibleScopes = getVisibleScopes();
      const stack = scopeStackRef.current;

      // 1. Pop closed scopes from stack top-down
      let poppedOpenerEl: HTMLElement | null = null;
      let poppedOpenerAnchor: FocusAnchorSnapshot | null = null;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (!visibleScopes.includes(stack[i].scopeEl)) {
          const popped = stack.splice(i, 1)[0];
          if (!poppedOpenerEl && !poppedOpenerAnchor) {
            poppedOpenerEl = popped.openerEl;
            poppedOpenerAnchor = popped.openerAnchor;
          }
        }
      }

      // 2. Push newly opened visible scopes
      let pushedNewScope: HTMLElement | null = null;
      for (const scopeEl of visibleScopes) {
        if (!stack.some((item) => item.scopeEl === scopeEl)) {
          const activeEl = document.activeElement as HTMLElement | null;
          const prevEl =
            activeEl &&
            activeEl !== document.body &&
            !scopeEl.contains(activeEl) &&
            activeEl.classList?.contains('tv-focusable')
              ? activeEl
              : lastFocusedRef.current.el && !scopeEl.contains(lastFocusedRef.current.el)
                ? lastFocusedRef.current.el
                : null;
          const openerAnchor = prevEl
            ? captureAnchor(prevEl)
            : lastFocusedRef.current.el && !scopeEl.contains(lastFocusedRef.current.el)
              ? lastFocusedRef.current.anchor
              : null;

          stack.push({
            scopeEl,
            openerEl: prevEl,
            openerAnchor,
          });
          pushedNewScope = scopeEl;
        }
      }

      const activeScope = getActiveScopeRoot();
      const currentActive = document.activeElement as HTMLElement | null;

      // 3. Auto-focus inside newly opened topmost scope
      if (pushedNewScope && pushedNewScope === activeScope) {
        if (!currentActive || !pushedNewScope.contains(currentActive) || !isElementVisible(currentActive)) {
          const preferred = pushedNewScope.querySelector<HTMLElement>('[data-tv-autofocus="true"]');
          const target =
            preferred && isElementVisible(preferred)
              ? preferred
              : getFocusableElements(pushedNewScope, false)[0] ?? null;
          if (target) {
            focusElement(target, document.documentElement.dataset.inputMode === 'remote');
            return;
          }
        }
      }

      // 4. Restore opener focus cleanly when a modal/popover closes
      const activeLayoutEditorPanel = document.querySelector<HTMLElement>(
        '[data-testid="chat-overlay-panel"][data-layout-editing]:not([data-layout-editing="off"])'
      );
      if (activeLayoutEditorPanel && isElementVisible(activeLayoutEditorPanel)) {
        if (!currentActive || !activeLayoutEditorPanel.contains(currentActive)) {
          activeLayoutEditorPanel.focus({ preventScroll: true });
        }
        return;
      }

      if (poppedOpenerEl || poppedOpenerAnchor) {
        const activeInsideCurrentScope =
          currentActive &&
          currentActive !== document.body &&
          isElementVisible(currentActive) &&
          (activeScope === document || activeScope.contains(currentActive));

        if (!activeInsideCurrentScope) {
          if (
            poppedOpenerEl &&
            isElementVisible(poppedOpenerEl) &&
            (activeScope === document || activeScope.contains(poppedOpenerEl))
          ) {
            focusElement(poppedOpenerEl, document.documentElement.dataset.inputMode === 'remote');
            return;
          }
          if (poppedOpenerAnchor && recoverFocusFromAnchor(poppedOpenerAnchor, activeScope)) {
            return;
          }
        }
      }

      // 5. General Focus Continuity Guard: if a focused button inside the same view/scope
      // unmounted or swapped DOM nodes (e.g. Check for Updates, Search Clear, Browse Hide,
      // Following Remove), keep focus anchored right there instead of dropping to body.
      if (isViewSwitchingRef.current) return;

      const recentlyClickedBackground = Date.now() - lastBackgroundPointerDownRef.current < 250;
      if (recentlyClickedBackground && document.documentElement.dataset.inputMode !== 'remote') {
        return;
      }

      const last = lastFocusedRef.current;
      if (!last.el || last.scopeRoot !== activeScope) return;

      // Do not yank focus into chat/pill when PlayerView intentionally auto-hides the OSD bars
      if (
        last.el.closest('[data-testid="player-osd-top"], [data-testid="player-osd-bottom"]') &&
        document.querySelector('[data-testid="player-stage"][data-osd-visible="false"]')
      ) {
        return;
      }

      const lostFocus =
        !currentActive ||
        currentActive === document.body ||
        !currentActive.isConnected ||
        !isElementVisible(currentActive);

      if (lostFocus) {
        const recoveredSameEl = isElementVisible(last.el) ? last.el : null;
        if (recoveredSameEl) {
          focusElement(recoveredSameEl, document.documentElement.dataset.inputMode === 'remote');
          return;
        }
        recoverFocusFromAnchor(last.anchor, activeScope);
      }
    };

    const scheduleReconcile = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(reconcileScopesAndFocus);
    };

    const observer = new MutationObserver(scheduleReconcile);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'aria-disabled', 'aria-hidden', 'inert', 'data-tv-scope', 'role', 'style', 'class'],
    });

    return () => {
      observer.disconnect();
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [focusElement, recoverFocusFromAnchor]);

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
        isViewSwitchingRef.current = false;
        setRemoteInputMode(true);
        if (isPipMoveModeActive()) {
          window.dispatchEvent(
            new CustomEvent('couchcast:pip-nudge', { detail: { direction } })
          );
          return true;
        }
        if (handlersRef.current.onBeforeMove?.(direction)) {
          return true;
        }
        const scope = getActiveScopeRoot();
        const active = document.activeElement as HTMLElement | null;
        const activeInPip = scope === document && isInsidePipRegion(active);
        const focusables = getFocusableElements(scope, activeInPip);
        if (focusables.length === 0) return false;

        let resolvedActive: HTMLElement | null =
          active && focusables.includes(active) ? active : null;
        if (!resolvedActive) {
          const last = lastFocusedRef.current;
          const bySameEl = last.el && focusables.includes(last.el) ? last.el : null;
          if (bySameEl) {
            resolvedActive = bySameEl;
          } else if (last.anchor.focusKey || last.anchor.testId || last.anchor.fallbackKey) {
            const recovered = recoverFocusFromAnchor(last.anchor, scope);
            if (recovered) return true;
          }

          if (!resolvedActive && last.anchor.rect) {
            const sameZonePool = focusables.filter(
              (el) => getElementPageZone(el) === last.anchor.zone
            );
            const fallbackPool = sameZonePool.length > 0 ? sameZonePool : focusables;
            const nearest =
              findNextSpatialCandidate(
                last.anchor.rect,
                fallbackPool.map((el) => ({ id: el, rect: el.getBoundingClientRect() })),
                direction
              ) ?? fallbackPool[0];
            if (nearest) {
              return focusElement(nearest);
            }
          }

          if (!resolvedActive) {
            if (scope === document && direction === 'ArrowLeft') {
              const sidebarEls = focusables.filter((el) => getElementPageZone(el) === 'sidebar');
              const mainEls = focusables.filter((el) => getElementPageZone(el) === 'main');
              const sidebarRect = toBoundingRect(sidebarEls);
              const mainRect = toBoundingRect(mainEls);
              const sidebarStackedAboveMain = Boolean(
                sidebarRect &&
                  mainRect &&
                  sidebarRect.bottom <= mainRect.top + 24 &&
                  Math.min(sidebarRect.right, mainRect.right) -
                    Math.max(sidebarRect.left, mainRect.left) >
                    Math.min(sidebarRect.width, mainRect.width) * 0.35
              );
              if (sidebarEls.length > 0 && !sidebarStackedAboveMain) {
                const topChannel = getTopSidebarChannelTarget(sidebarEls);
                if (topChannel) return focusElement(topChannel);
              }
            }
            if (scope === document && direction === 'ArrowUp') {
              const currentHeaderTab = document.querySelector<HTMLElement>(
                'header [aria-current="page"]'
              );
              if (currentHeaderTab && isElementVisible(currentHeaderTab)) {
                return focusElement(currentHeaderTab);
              }
            }
            return focusFirstInScope();
          }
        }

        const currentActive: HTMLElement = resolvedActive;

        if (isRangeInput(currentActive)) {
          const requiresToggle = currentActive.dataset.tvRangeToggle === 'true';
          const isEditingRange = currentActive.dataset.tvRangeEditing === 'true';
          const usesVerticalAdjust = currentActive.dataset.tvRangeKeys === 'vertical';

          if (requiresToggle) {
            if (isEditingRange) {
              if (usesVerticalAdjust && (direction === 'ArrowUp' || direction === 'ArrowDown')) {
                adjustRangeSlider(currentActive, direction === 'ArrowUp' ? 1 : -1);
              } else if (
                !usesVerticalAdjust &&
                (direction === 'ArrowLeft' || direction === 'ArrowRight')
              ) {
                adjustRangeSlider(currentActive, direction === 'ArrowRight' ? 1 : -1);
              }
              return true;
            }
          } else {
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
            }
          }
        }

        const currentRect = currentActive.getBoundingClientRect();
        const toCandidates = (els: HTMLElement[]) =>
          els
            .filter((el) => el !== currentActive)
            .map((el) => ({ id: el, rect: el.getBoundingClientRect() }));

        // Zone-aware navigation in the primary document shell
        if (
          scope === document &&
          !activeInPip &&
          !currentActive.closest('[data-testid="player-stage"]')
        ) {
          const zone = getElementPageZone(currentActive);
          if (zone !== 'other') {
            const byZone: Record<PageZone, HTMLElement[]> = {
              'top-banner': [],
              header: [],
              'floating-pill': [],
              sidebar: [],
              'settings-nav': [],
              main: [],
              pip: [],
              other: [],
            };
            for (const el of focusables) {
              byZone[getElementPageZone(el)].push(el);
            }

            const sidebarRect = toBoundingRect(byZone.sidebar);
            const mainRect = toBoundingRect(byZone.main);
            const settingsNavRect = toBoundingRect(byZone['settings-nav']);

            const sidebarStackedAboveMain = Boolean(
              sidebarRect &&
                mainRect &&
                sidebarRect.bottom <= mainRect.top + 24 &&
                Math.min(sidebarRect.right, mainRect.right) -
                  Math.max(sidebarRect.left, mainRect.left) >
                  Math.min(sidebarRect.width, mainRect.width) * 0.35
            );
            const settingsNavHorizontal = Boolean(
              settingsNavRect && settingsNavRect.width > settingsNavRect.height * 1.4
            );

            const layoutSummary: ZoneLayoutSummary = {
              hasTopBanner: byZone['top-banner'].length > 0,
              hasHeader: byZone.header.length > 0,
              hasFloatingPill: byZone['floating-pill'].length > 0,
              hasSidebar: byZone.sidebar.length > 0,
              hasSettingsNav: byZone['settings-nav'].length > 0,
              hasMain: byZone.main.length > 0,
              sidebarStackedAboveMain,
              settingsNavHorizontal,
            };

            // 1. Try moving within the current zone first
            let withinZoneTarget: HTMLElement | null = null;
            if (zone === 'main') {
              const columnEl = currentActive.closest<HTMLElement>('[data-tv-column]');
              const columnsWrap = columnEl?.closest<HTMLElement>('[data-tv-columns="true"]');
              if (columnEl && columnsWrap) {
                const colItems = byZone.main.filter((el) => columnEl.contains(el));
                withinZoneTarget = findNextSpatialCandidate(
                  currentRect,
                  toCandidates(colItems),
                  direction
                );
                if (!withinZoneTarget) {
                  const allColumns = Array.from(
                    columnsWrap.querySelectorAll<HTMLElement>('[data-tv-column]')
                  ).filter((c) => c !== columnEl && c.getBoundingClientRect().width > 0);
                  withinZoneTarget = findColumnTransitionCandidate(
                    currentRect,
                    columnEl.getBoundingClientRect(),
                    allColumns.map((col) => ({
                      rect: col.getBoundingClientRect(),
                      items: toCandidates(byZone.main.filter((el) => col.contains(el))),
                    })),
                    direction
                  );
                }
              } else {
                withinZoneTarget = findNextSpatialCandidate(
                  currentRect,
                  toCandidates(byZone.main),
                  direction
                );
              }
            } else if (zone === 'settings-nav') {
              const allowAxis = settingsNavHorizontal
                ? direction === 'ArrowLeft' || direction === 'ArrowRight'
                : direction === 'ArrowUp' || direction === 'ArrowDown';
              if (allowAxis) {
                withinZoneTarget = findNextSpatialCandidate(
                  currentRect,
                  toCandidates(byZone['settings-nav']),
                  direction
                );
              }
            } else {
              withinZoneTarget = findNextSpatialCandidate(
                currentRect,
                toCandidates(byZone[zone]),
                direction
              );
            }

            if (withinZoneTarget) {
              return focusElement(withinZoneTarget);
            }

            // 2. Cleanly transition across landmark zones using the responsive zone graph
            const fallbackZones = computeZoneFallbackOrder(zone, direction, layoutSummary);

            // Preserve header -> ArrowDown -> Settings rail active category shortcut
            if (
              zone === 'header' &&
              direction === 'ArrowDown' &&
              currentActive.closest('nav[aria-label="Primary navigation"]') &&
              byZone['settings-nav'].length > 0
            ) {
              const activeSettingsCat = byZone['settings-nav'].find(
                (el) => el.getAttribute('aria-current') === 'page'
              );
              if (activeSettingsCat) return focusElement(activeSettingsCat);
            }

            for (const targetZone of fallbackZones) {
              const pool = byZone[targetZone];
              if (pool.length === 0) continue;

              // Left from Header tab, Settings top bar, or main cards jumps straight to topmost pinned or top sidebar channel
              if (
                targetZone === 'sidebar' &&
                direction === 'ArrowLeft' &&
                (zone === 'header' || zone === 'settings-nav' || zone === 'main')
              ) {
                const topChannel = getTopSidebarChannelTarget(pool);
                if (topChannel) return focusElement(topChannel);
              }

              // Entering settings-nav from any adjacent zone focuses the active category tab cleanly
              if (targetZone === 'settings-nav') {
                const activeCat = pool.find((el) => el.getAttribute('aria-current') === 'page');
                if (activeCat) return focusElement(activeCat);
              }

              // Entering a Settings sub-menu from the category bar (Down or Right) always starts at the top control
              if (
                zone === 'settings-nav' &&
                (direction === 'ArrowRight' || direction === 'ArrowDown') &&
                targetZone === 'main'
              ) {
                const topSubmenuControl = findTopMostCandidate(toCandidates(pool));
                if (topSubmenuControl) return focusElement(topSubmenuControl);
              }

              // Entering sidebar from right uses primary row buttons (not small pin/follow buttons)
              const targetCandidates =
                targetZone === 'sidebar' && (direction === 'ArrowLeft' || direction === 'ArrowRight')
                  ? getPrimarySidebarEntries(pool)
                  : pool;

              const candidateTarget = findCrossZoneCandidate(
                currentRect,
                toCandidates(targetCandidates),
                direction
              );
              if (candidateTarget) {
                return focusElement(candidateTarget);
              }
            }

            return false;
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
    [adjustRangeSlider, focusElement, focusFirstInScope, recoverFocusFromAnchor]
  );

  const activateFocused = useCallback((): boolean => {
    try {
      setRemoteInputMode(true);
      if (handlersRef.current.onBeforeActivate?.()) {
        return true;
      }
      const scope = getActiveScopeRoot();
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || !isElementVisible(active)) {
        if (
          lastFocusedRef.current.scopeRoot === scope &&
          recoverFocusFromAnchor(lastFocusedRef.current.anchor, scope)
        ) {
          return false;
        }
        focusFirstInScope();
        return false;
      }
      if (active.dataset.holdConfirm === 'true') {
        return true;
      }
      if (isRangeInput(active) && active.dataset.tvRangeToggle === 'true') {
        const nextEditing = active.dataset.tvRangeEditing !== 'true';
        setRangeEditingState(active, nextEditing);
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
  }, [focusFirstInScope, recoverFocusFromAnchor]);

  const scrollActiveRegion = useCallback((deltaY: number) => {
    try {
      // 1. Scroll active dialog sub-pane (e.g., ChannelInfoModal VODs)
      const scopes = getVisibleScopes();
      if (scopes.length > 0) {
        const topScope = scopes[scopes.length - 1];
        const scrollableInScope = Array.from(
          topScope.querySelectorAll<HTMLElement>('.tv-scroll')
        ).find((el) => isElementVisible(el) && el.scrollHeight > el.clientHeight + 2);
        if (scrollableInScope) {
          const maxTop = Math.max(0, scrollableInScope.scrollHeight - scrollableInScope.clientHeight);
          scrollableInScope.scrollTop = Math.max(
            0,
            Math.min(maxTop, scrollableInScope.scrollTop + deltaY)
          );
          return;
        }
      }

      // 2. Scroll live Chat list if visible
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

      // 3. Never scroll hidden background window behind fullscreen player (scroll player drawer sidebar if open instead)
      const fullscreenStage = document.querySelector<HTMLElement>(
        '[data-testid="player-stage"][data-player-mode="fullscreen"]'
      );
      if (fullscreenStage && isElementVisible(fullscreenStage)) {
        const drawerSidebar = fullscreenStage.querySelector<HTMLElement>(
          '[data-testid="player-channels-drawer"][data-open="true"] [data-testid="channel-sidebar"]'
        );
        if (drawerSidebar && isElementVisible(drawerSidebar)) {
          const maxTop = Math.max(0, drawerSidebar.scrollHeight - drawerSidebar.clientHeight);
          drawerSidebar.scrollTop = Math.max(0, Math.min(maxTop, drawerSidebar.scrollTop + deltaY));
        }
        return;
      }

      // 4. Scroll focused ChannelSidebar pane when user is browsing inside it
      const active = document.activeElement as HTMLElement | null;
      const focusedSidebar = active?.closest<HTMLElement>('[data-testid="channel-sidebar"]');
      if (
        focusedSidebar &&
        isElementVisible(focusedSidebar) &&
        focusedSidebar.scrollHeight > focusedSidebar.clientHeight + 2
      ) {
        const maxTop = Math.max(0, focusedSidebar.scrollHeight - focusedSidebar.clientHeight);
        focusedSidebar.scrollTop = Math.max(
          0,
          Math.min(maxTop, focusedSidebar.scrollTop + deltaY)
        );
        return;
      }

      // 5. Safe clamped document window scroll
      const maxDocScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      if (maxDocScroll <= 0) return;
      const nextWinY = Math.max(0, Math.min(maxDocScroll, window.scrollY + deltaY));
      if (nextWinY !== window.scrollY) {
        window.scrollTo({ top: nextWinY, behavior: 'auto' });
      }
    } catch (error: unknown) {
      logOperationError('spatialNav.scrollRegion', error);
    }
  }, []);

  // Automatically restore clear 10-foot focus when switching top-level views
  useEffect(() => {
    const activeBeforeSwitch = document.activeElement as HTMLElement | null;
    const wasInHeader = Boolean(activeBeforeSwitch?.closest('header'));
    if (viewKeyRef.current !== activeViewKey) {
      viewKeyRef.current = activeViewKey;
      isViewSwitchingRef.current = true;
      lastFocusedRef.current = {
        el: null,
        anchor: { zone: 'other' },
        scopeRoot: document,
      };
    }

    const timer = window.setTimeout(() => {
      if (!isViewSwitchingRef.current) return;
      isViewSwitchingRef.current = false;
      const active = document.activeElement as HTMLElement | null;
      const inRemoteMode = document.documentElement.dataset.inputMode === 'remote';
      if (inRemoteMode || !active || active === document.body) {
        const scope = getActiveScopeRoot();
        const headerCurrent = scope.querySelector<HTMLElement>('header [aria-current="page"]');
        const preferred =
          wasInHeader && headerCurrent && isElementVisible(headerCurrent)
            ? headerCurrent
            : (scope.querySelector<HTMLElement>('[data-tv-autofocus="true"]') ?? headerCurrent);
        if (preferred && isElementVisible(preferred)) {
          preferred.focus({ preventScroll: true });
          scrollElementIntoSafeView(preferred);
        }
      }
    }, 40);
    return () => {
      window.clearTimeout(timer);
    };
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
        if (
          document.visibilityState !== 'visible' ||
          (window as unknown as { __COUCHCAST_WINDOW_FOCUSED__?: boolean })
            .__COUCHCAST_WINDOW_FOCUSED__ === false
        ) {
          return;
        }

        const active = document.activeElement as HTMLElement | null;
        const inTextInput = isTextInput(active);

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
          if (isPipMoveModeActive()) {
            return;
          }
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

        if (
          (e.key === 'Enter' || e.key === ' ' || e.key === 'Select' || e.key === 'NumpadEnter') &&
          isRangeInput(active) &&
          active.dataset.tvRangeToggle === 'true'
        ) {
          e.preventDefault();
          activateFocused();
          return;
        }

        if (e.key === 'Enter') {
          if (
            active &&
            active.tagName === 'INPUT' &&
            (active as HTMLInputElement).type === 'checkbox'
          ) {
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
          if (isRangeInput(active) && active.dataset.tvRangeEditing === 'true') {
            setRangeEditingState(active, false);
            return;
          }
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
          return;
        }

        if (
          e.key === 'AudioVolumeUp' ||
          e.key === 'VolumeUp' ||
          e.key === '+' ||
          e.key === '='
        ) {
          e.preventDefault();
          handlersRef.current.onVolumeStep?.(1);
          return;
        }

        if (
          e.key === 'AudioVolumeDown' ||
          e.key === 'VolumeDown' ||
          e.key === '-' ||
          e.key === '_'
        ) {
          e.preventDefault();
          handlersRef.current.onVolumeStep?.(-1);
          return;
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

    const onCaptureVolumeKeyDown = (e: KeyboardEvent) => {
      try {
        if (
          document.visibilityState !== 'visible' ||
          (window as unknown as { __COUCHCAST_WINDOW_FOCUSED__?: boolean })
            .__COUCHCAST_WINDOW_FOCUSED__ === false
        ) {
          return;
        }
        const volumeDir = resolveKeyboardVolumeDirection(e);
        if (volumeDir !== null) {
          e.preventDefault();
          e.stopPropagation();
          handlersRef.current.onVolumeStep?.(volumeDir);
        }
      } catch (error: unknown) {
        logOperationError('spatialNav.volumeShortcut', error, { key: e.key });
      }
    };

    window.addEventListener('keydown', onCaptureVolumeKeyDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      clearChannelHold();
      window.removeEventListener('keydown', onCaptureVolumeKeyDown, true);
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
