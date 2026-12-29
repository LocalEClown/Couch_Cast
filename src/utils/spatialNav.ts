export type SpatialDirection = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SpatialCandidate<T = unknown> {
  id: T;
  rect: RectLike;
}

/**
 * Computes the best next focusable target in a 2D living-room TV layout for D-Pad / Arrow navigation.
 *
 * Horizontal moves stay strictly on the same visual row (Y-overlapping elements first, with only a
 * small alignment tolerance for uneven button heights on the same row). They never leap diagonally
 * across distant rows or sections.
 *
 * Vertical moves prioritize same-column (X-overlapping) rows while refusing to skip an immediately
 * adjacent off-axis row (such as right-aligned Settings controls) and rejecting distant cross-screen
 * horizontal jumps so focus can exit cleanly into adjacent landmark zones (like the top Header).
 */
export function findNextSpatialCandidate<T>(
  current: RectLike,
  candidates: ReadonlyArray<SpatialCandidate<T>>,
  direction: SpatialDirection
): T | null {
  const curCx = current.left + current.width / 2;
  const curCy = current.top + current.height / 2;
  const EPSILON = 2;

  const isHorizontal = direction === 'ArrowLeft' || direction === 'ArrowRight';

  if (isHorizontal) {
    let bestOverlapId: T | null = null;
    let bestOverlapScore = Number.POSITIVE_INFINITY;

    let bestNearRowId: T | null = null;
    let bestNearRowScore = Number.POSITIVE_INFINITY;

    for (const cand of candidates) {
      const r = cand.rect;
      if (r.width <= 0 || r.height <= 0) continue;

      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;

      if (direction === 'ArrowRight' && cx <= curCx + EPSILON) continue;
      if (direction === 'ArrowLeft' && cx >= curCx - EPSILON) continue;

      const isEdgeSeparated =
        direction === 'ArrowRight'
          ? r.left >= current.right - EPSILON
          : current.left >= r.right - EPSILON;

      const primaryGap = isEdgeSeparated
        ? Math.max(0, direction === 'ArrowRight' ? r.left - current.right : current.left - r.right)
        : Math.max(0, direction === 'ArrowRight' ? cx - curCx : curCx - cx) + 40;

      const yOverlap = Math.min(current.bottom, r.bottom) - Math.max(current.top, r.top);
      const minH = Math.max(1, Math.min(current.height, r.height));
      const verticalDist = Math.abs(cy - curCy);

      // Tier 1: True same-row overlap on Y
      if (yOverlap > 0) {
        const overlapRatio = Math.min(1, yOverlap / minH);
        const score =
          primaryGap * 1.0 +
          verticalDist * 0.55 +
          (1 - overlapRatio) * 16 +
          Math.hypot(cx - curCx, cy - curCy) * 0.03;

        if (score < bestOverlapScore) {
          bestOverlapScore = score;
          bestOverlapId = cand.id;
        }
        continue;
      }

      // Tier 2: Small vertical tolerance ONLY for slightly offset controls on the same visual row
      const verticalGap = Math.max(
        0,
        r.top > current.bottom ? r.top - current.bottom : current.top - r.bottom
      );
      if (verticalGap <= 10 && verticalDist <= minH * 0.55 + 10) {
        const score = primaryGap * 1.05 + verticalGap * 3.0 + verticalDist * 0.45;
        if (score < bestNearRowScore) {
          bestNearRowScore = score;
          bestNearRowId = cand.id;
        }
      }
    }

    return bestOverlapId ?? bestNearRowId;
  }

  const pickVerticalBest = (strictVerticalEdge: boolean, enforceCone: boolean): T | null => {
    let bestId: T | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const cand of candidates) {
      const r = cand.rect;
      if (r.width <= 0 || r.height <= 0) continue;

      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;

      if (direction === 'ArrowDown' && cy <= curCy + EPSILON) continue;
      if (direction === 'ArrowUp' && cy >= curCy - EPSILON) continue;

      const minH = Math.min(current.height, r.height);
      const yOverlap = Math.min(current.bottom, r.bottom) - Math.max(current.top, r.top);

      if (strictVerticalEdge) {
        // Strictly reject same-row elements whose bounds overlap significantly on Y
        if (yOverlap > Math.min(6, minH * 0.25)) continue;
        if (direction === 'ArrowDown' && r.top < current.bottom - Math.min(6, minH * 0.2)) continue;
        if (direction === 'ArrowUp' && r.bottom > current.top + Math.min(6, minH * 0.2)) continue;
      } else {
        // Fallback pass: still reject elements sharing a substantial horizontal band
        if (yOverlap > minH * 0.45) continue;
        if (Math.abs(cy - curCy) < Math.max(10, minH * 0.55)) continue;
      }

      const primaryGap =
        direction === 'ArrowDown'
          ? Math.max(0, r.top >= current.bottom - EPSILON ? r.top - current.bottom : cy - curCy)
          : Math.max(0, current.top >= r.bottom - EPSILON ? current.top - r.bottom : curCy - cy);

      const xOverlap = Math.min(current.right, r.right) - Math.max(current.left, r.left);
      const horizontalGap =
        xOverlap > 0
          ? 0
          : cx < current.left
            ? Math.max(0, current.left - r.right)
            : Math.max(0, r.left - current.right);

      // Reject far-off diagonal targets unless they sit on a very close adjacent section row
      if (enforceCone && xOverlap <= 0) {
        const maxHorizontalReach = Math.min(440, Math.max(240, primaryGap * 1.45));
        if (horizontalGap > maxHorizontalReach) {
          continue;
        }
      } else if (!enforceCone && xOverlap <= 0) {
        // Even in the relaxed pass, never leap > 440px sideways when the target is far vertically
        if (primaryGap > 180 && horizontalGap > 440) {
          continue;
        }
      }

      const centerOffset = Math.abs(cx - curCx);
      const minW = Math.max(1, Math.min(current.width, r.width));
      const hasMeaningfulOverlap = xOverlap >= Math.min(8, minW * 0.25);
      const overlapRatio = hasMeaningfulOverlap ? Math.min(1, xOverlap / minW) : 0;

      const score =
        hasMeaningfulOverlap
          ? primaryGap * 1.35 +
            centerOffset * 0.2 +
            (1 - overlapRatio) * 32 +
            Math.hypot(cx - curCx, cy - curCy) * 0.03
          : primaryGap * 2.2 +
            horizontalGap * 1.15 +
            centerOffset * 0.1 +
            36 +
            Math.hypot(cx - curCx, cy - curCy) * 0.03;

      if (score < bestScore) {
        bestScore = score;
        bestId = cand.id;
      }
    }

    return bestId;
  };

  return (
    pickVerticalBest(true, true) ??
    pickVerticalBest(true, false) ??
    pickVerticalBest(false, false)
  );
}

/**
 * Selects the best entry candidate when crossing cleanly from one landmark zone or column
 * to an adjacent zone (e.g. Sidebar -> Main, Main -> Sidebar, Column 1 -> Column 2, Top -> Header).
 */
export function findCrossZoneCandidate<T>(
  current: RectLike,
  candidates: ReadonlyArray<SpatialCandidate<T>>,
  direction: SpatialDirection
): T | null {
  if (candidates.length === 0) return null;

  const curCx = current.left + current.width / 2;
  const curCy = current.top + current.height / 2;
  const isHorizontal = direction === 'ArrowLeft' || direction === 'ArrowRight';

  let bestId: T | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    const r = cand.rect;
    if (r.width <= 0 || r.height <= 0) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    if (isHorizontal) {
      // Entering a side zone: strongly prefer the nearest entering column edge so focus never
      // leapfrogs Column 1 to land in Column 2, while breaking ties by vertical proximity.
      const yOverlap = Math.min(current.bottom, r.bottom) - Math.max(current.top, r.top);
      const verticalGap =
        yOverlap > 0
          ? 0
          : r.top > current.bottom
            ? r.top - current.bottom
            : current.top - r.bottom;
      const verticalDist = Math.abs(cy - curCy);
      const edgeDist =
        direction === 'ArrowRight'
          ? Math.max(0, r.left - current.right)
          : Math.max(0, current.left - r.right);

      const score =
        edgeDist * 1.65 +
        (yOverlap > 0 ? 0 : verticalGap * 1.15 + 16) +
        verticalDist * 0.45;

      if (score < bestScore) {
        bestScore = score;
        bestId = cand.id;
      }
    } else {
      // Entering Header (ArrowUp) or Main/Sidebar below Header (ArrowDown): prefer nearest row + X alignment
      const xOverlap = Math.min(current.right, r.right) - Math.max(current.left, r.left);
      const horizontalGap =
        xOverlap > 0
          ? 0
          : cx < current.left
            ? Math.max(0, current.left - r.right)
            : Math.max(0, r.left - current.right);
      const centerOffset = Math.abs(cx - curCx);
      const verticalGap =
        direction === 'ArrowDown'
          ? Math.max(0, r.top - current.bottom)
          : Math.max(0, current.top - r.bottom);

      const score =
        verticalGap * 1.45 +
        (xOverlap > 0 ? centerOffset * 0.35 : horizontalGap * 1.15 + centerOffset * 0.25 + 16);

      if (score < bestScore) {
        bestScore = score;
        bestId = cand.id;
      }
    }
  }

  return bestId;
}

/**
 * Selects the topmost (and leftmost within the top visual row) focusable candidate.
 * Used when entering a Settings sub-menu sheet from the left category rail so pressing Right
 * from lower tabs (like System) always lands on the top control of the sub-menu.
 */
export function findTopMostCandidate<T>(
  candidates: ReadonlyArray<SpatialCandidate<T>>
): T | null {
  let best: SpatialCandidate<T> | null = null;
  const SAME_ROW_TOLERANCE_PX = 12;

  for (const cand of candidates) {
    const r = cand.rect;
    if (r.width <= 0 || r.height <= 0) continue;

    if (!best) {
      best = cand;
      continue;
    }

    const topDiff = r.top - best.rect.top;
    if (topDiff < -SAME_ROW_TOLERANCE_PX) {
      best = cand;
    } else if (Math.abs(topDiff) <= SAME_ROW_TOLERANCE_PX && r.left < best.rect.left) {
      best = cand;
    }
  }

  return best ? best.id : null;
}

export type PageZone =
  | 'top-banner'
  | 'header'
  | 'floating-pill'
  | 'sidebar'
  | 'settings-nav'
  | 'main'
  | 'pip'
  | 'other';

export interface ZoneLayoutSummary {
  hasTopBanner: boolean;
  hasHeader: boolean;
  hasFloatingPill: boolean;
  hasSidebar: boolean;
  hasSettingsNav: boolean;
  hasMain: boolean;
  sidebarStackedAboveMain: boolean;
  settingsNavHorizontal: boolean;
}

/**
 * Computes ordered fallback target zones when focus reaches the edge of its current landmark zone.
 * Handles both wide desktop side-by-side layouts and mobile/tablet (< lg) stacked layouts.
 */
export function computeZoneFallbackOrder(
  currentZone: PageZone,
  direction: SpatialDirection,
  layout: ZoneLayoutSummary
): PageZone[] {
  const out: PageZone[] = [];
  const push = (zone: PageZone, available: boolean) => {
    if (available && zone !== currentZone && !out.includes(zone)) {
      out.push(zone);
    }
  };

  if (currentZone === 'top-banner') {
    if (direction === 'ArrowDown') {
      push('header', layout.hasHeader);
      push('floating-pill', layout.hasFloatingPill);
      push('settings-nav', layout.hasSettingsNav);
      push('main', layout.hasMain);
      push('sidebar', layout.hasSidebar);
    }
    return out;
  }

  if (currentZone === 'header') {
    if (direction === 'ArrowUp') {
      push('top-banner', layout.hasTopBanner);
      return out;
    }
    if (direction === 'ArrowLeft') {
      push('floating-pill', layout.hasFloatingPill);
      push('sidebar', layout.hasSidebar && !layout.sidebarStackedAboveMain);
      return out;
    }
    if (direction === 'ArrowDown') {
      if (layout.sidebarStackedAboveMain) {
        push('sidebar', layout.hasSidebar);
      }
      push('settings-nav', layout.hasSettingsNav);
      push('main', layout.hasMain);
      push('floating-pill', layout.hasFloatingPill);
      push('sidebar', layout.hasSidebar);
    }
    return out;
  }

  if (currentZone === 'floating-pill') {
    if (direction === 'ArrowUp') {
      push('header', layout.hasHeader);
      push('top-banner', layout.hasTopBanner);
    } else if (direction === 'ArrowDown') {
      push('sidebar', layout.hasSidebar);
      push('settings-nav', layout.hasSettingsNav);
      push('main', layout.hasMain);
    } else if (direction === 'ArrowRight') {
      push('settings-nav', layout.hasSettingsNav);
      push('main', layout.hasMain);
      push('header', layout.hasHeader);
    }
    return out;
  }

  if (currentZone === 'sidebar') {
    if (direction === 'ArrowUp') {
      push('floating-pill', layout.hasFloatingPill);
      push('header', layout.hasHeader);
      push('top-banner', layout.hasTopBanner);
    } else if (direction === 'ArrowDown' && layout.sidebarStackedAboveMain) {
      push('settings-nav', layout.hasSettingsNav);
      push('main', layout.hasMain);
    } else if (direction === 'ArrowRight' && !layout.sidebarStackedAboveMain) {
      push('settings-nav', layout.hasSettingsNav && !layout.settingsNavHorizontal);
      push('main', layout.hasMain);
    }
    return out;
  }

  if (currentZone === 'settings-nav') {
    if (direction === 'ArrowUp') {
      if (layout.sidebarStackedAboveMain) {
        push('sidebar', layout.hasSidebar);
      }
      push('header', layout.hasHeader);
      push('top-banner', layout.hasTopBanner);
    } else if (direction === 'ArrowDown' && layout.settingsNavHorizontal) {
      push('main', layout.hasMain);
    } else if (direction === 'ArrowLeft' && !layout.sidebarStackedAboveMain) {
      push('sidebar', layout.hasSidebar);
    } else if (direction === 'ArrowRight' && !layout.settingsNavHorizontal) {
      push('main', layout.hasMain);
    }
    return out;
  }

  if (currentZone === 'main') {
    if (direction === 'ArrowUp') {
      if (layout.settingsNavHorizontal) {
        push('settings-nav', layout.hasSettingsNav);
      }
      if (layout.sidebarStackedAboveMain) {
        push('sidebar', layout.hasSidebar);
      }
      push('floating-pill', layout.hasFloatingPill);
      push('header', layout.hasHeader);
      push('top-banner', layout.hasTopBanner);
    } else if (direction === 'ArrowLeft' && !layout.sidebarStackedAboveMain) {
      push('settings-nav', layout.hasSettingsNav && !layout.settingsNavHorizontal);
      push('sidebar', layout.hasSidebar);
    }
    return out;
  }

  return out;
}

/**
 * Finds the next target across multi-column `[data-tv-columns="true"]` containers
 * supporting both desktop side-by-side columns (ArrowLeft/ArrowRight) AND responsive
 * stacked columns on smaller viewports (ArrowUp/ArrowDown).
 */
export function findColumnTransitionCandidate<T>(
  current: RectLike,
  currentColRect: RectLike,
  siblingColumns: ReadonlyArray<{ rect: RectLike; items: ReadonlyArray<SpatialCandidate<T>> }>,
  direction: SpatialDirection
): T | null {
  const isHorizontal = direction === 'ArrowLeft' || direction === 'ArrowRight';
  const matchingItems: SpatialCandidate<T>[] = [];

  for (const col of siblingColumns) {
    const r = col.rect;
    if (r.width <= 0 || r.height <= 0) continue;
    const yOv = Math.min(currentColRect.bottom, r.bottom) - Math.max(currentColRect.top, r.top);

    if (isHorizontal) {
      if (yOv <= 0) continue;
      if (direction === 'ArrowRight' && r.left >= currentColRect.right - 8) {
        matchingItems.push(...col.items);
      } else if (direction === 'ArrowLeft' && r.right <= currentColRect.left + 8) {
        matchingItems.push(...col.items);
      }
    } else {
      // Vertically stacked sibling column (when breakpoint collapses 2 columns to 1 vertical stack)
      if (yOv > 8) continue;
      if (direction === 'ArrowDown' && r.top >= currentColRect.bottom - 12) {
        matchingItems.push(...col.items);
      } else if (direction === 'ArrowUp' && r.bottom <= currentColRect.top + 12) {
        matchingItems.push(...col.items);
      }
    }
  }

  if (matchingItems.length === 0) return null;
  return findCrossZoneCandidate(current, matchingItems, direction);
}

/**
 * Computes safe vertical scroll delta for document window scrolling so focused elements
 * never hide underneath sticky top chrome (Update banner + Header).
 */
export function computeSafeScrollDelta(params: {
  targetTop: number;
  targetBottom: number;
  viewportHeight: number;
  stickyTopBottom: number;
  topPadding?: number;
  bottomPadding?: number;
}): number {
  const {
    targetTop,
    targetBottom,
    viewportHeight,
    stickyTopBottom,
    topPadding = 16,
    bottomPadding = 24,
  } = params;

  if (viewportHeight <= 0) return 0;

  const safeTop = Math.max(0, stickyTopBottom) + topPadding;
  const safeBottom = Math.max(safeTop + 24, viewportHeight - bottomPadding);

  if (targetTop < safeTop) {
    return Math.round(targetTop - safeTop);
  }
  if (targetBottom > safeBottom) {
    const needed = targetBottom - safeBottom;
    const maxWithoutClippingTop = Math.max(0, targetTop - safeTop);
    return Math.round(Math.min(needed, maxWithoutClippingTop));
  }
  return 0;
}

/**
 * Computes scroll delta needed inside a bounded scrollable container (`.tv-scroll`)
 * without triggering outer window scrolling.
 */
export function computeContainerScrollDelta(params: {
  targetTop: number;
  targetBottom: number;
  containerTop: number;
  containerBottom: number;
  padding?: number;
}): number {
  const { targetTop, targetBottom, containerTop, containerBottom, padding = 10 } = params;
  const safeTop = containerTop + padding;
  const safeBottom = Math.max(safeTop + 20, containerBottom - padding);

  if (targetTop < safeTop) {
    return Math.round(targetTop - safeTop);
  }
  if (targetBottom > safeBottom) {
    const needed = targetBottom - safeBottom;
    const maxWithoutClippingTop = Math.max(0, targetTop - safeTop);
    return Math.round(Math.min(needed, maxWithoutClippingTop));
  }
  return 0;
}

export interface FocusAnchorSnapshot {
  focusKey?: string | null;
  testId?: string | null;
  fallbackKey?: string | null;
  groupId?: string | null;
  indexInGroup?: number;
  zone: PageZone;
  rect?: RectLike | null;
}

export interface FocusFallbackCandidate<T = unknown> {
  id: T;
  focusKey?: string | null;
  testId?: string | null;
  groupId?: string | null;
  zone: PageZone;
  rect: RectLike;
}

/**
 * Selects the highest-continuity replacement element when a focused control unmounts,
 * swaps DOM nodes (e.g. Check for Updates -> Available), or clears itself (Search Clear X).
 * Keeps focus firmly anchored in the user's current context instead of jumping to left tabs.
 */
export function selectFocusFallbackCandidate<T>(
  anchor: FocusAnchorSnapshot,
  pool: ReadonlyArray<FocusFallbackCandidate<T>>
): T | null {
  if (pool.length === 0) return null;

  if (anchor.focusKey) {
    const byKey = pool.find((c) => c.focusKey === anchor.focusKey);
    if (byKey) return byKey.id;
  }

  if (anchor.testId) {
    const byTestId = pool.find((c) => c.testId === anchor.testId);
    if (byTestId) return byTestId.id;
  }

  if (anchor.fallbackKey) {
    const byFallback = pool.find(
      (c) => c.focusKey === anchor.fallbackKey || c.testId === anchor.fallbackKey
    );
    if (byFallback) return byFallback.id;
  }

  if (anchor.groupId) {
    const groupMembers = pool.filter((c) => c.groupId === anchor.groupId);
    if (groupMembers.length > 0) {
      const idx = Math.max(
        0,
        Math.min(groupMembers.length - 1, anchor.indexInGroup ?? 0)
      );
      return groupMembers[idx].id;
    }
  }

  const sameZone = pool.filter((c) => c.zone === anchor.zone);
  const candidatePool = sameZone.length > 0 ? sameZone : pool;

  if (anchor.rect) {
    const ax = anchor.rect.left + anchor.rect.width / 2;
    const ay = anchor.rect.top + anchor.rect.height / 2;
    let best = candidatePool[0];
    let bestDist = Number.POSITIVE_INFINITY;
    for (const cand of candidatePool) {
      const cx = cand.rect.left + cand.rect.width / 2;
      const cy = cand.rect.top + cand.rect.height / 2;
      const dist = Math.hypot(cx - ax, cy - ay);
      if (dist < bestDist) {
        bestDist = dist;
        best = cand;
      }
    }
    return best.id;
  }

  return candidatePool[0].id;
}

/**
 * Pure helper for cycling between top-level navigation tabs with LB / RB (L1 / R1) or PageUp / PageDown.
 */
export function cycleTabOrder<T>(tabs: ReadonlyArray<T>, current: T, delta: -1 | 1): T {
  if (tabs.length === 0) return current;
  const idx = tabs.indexOf(current);
  if (idx < 0) return tabs[0];
  return tabs[(idx + delta + tabs.length) % tabs.length];
}

export type PlayerBottomLeftControlId = 'play' | 'live' | 'volume';
export type PlayerTopControlId = 'back' | 'channels-tab' | 'follow';

/**
 * Routes vertical navigation between the left lower transport controls and the top-left
 * Back / Channels Sidebar controls so pressing Up from the left side of the lower bar
 * never jumps horizontally across the viewport into chat.
 */
export function resolvePlayerVerticalShortcut(
  direction: SpatialDirection,
  source:
    | { zone: 'bottom-left'; control: PlayerBottomLeftControlId }
    | { zone: 'top-header'; control: PlayerTopControlId }
):
  | { zone: 'top-header'; control: PlayerTopControlId }
  | { zone: 'bottom-left'; control: PlayerBottomLeftControlId }
  | null {
  if (direction === 'ArrowUp' && source.zone === 'bottom-left') {
    if (source.control === 'play') {
      return { zone: 'top-header', control: 'back' };
    }
    return { zone: 'top-header', control: 'channels-tab' };
  }

  if (direction === 'ArrowDown' && source.zone === 'top-header') {
    if (source.control === 'back') {
      return { zone: 'bottom-left', control: 'play' };
    }
    if (source.control === 'channels-tab') {
      return { zone: 'bottom-left', control: 'live' };
    }
  }

  return null;
}

export interface PlayerNavSnapshot {
  osdVisible: boolean;
  hasOpenModal: boolean;
  hasOpenMenu: boolean;
  chatMode: 'overlay' | 'docked' | 'fullscreen-docked' | 'hidden';
  chatLayoutEditing: boolean;
  isScrollPaused: boolean;
  hasTopChatBanner?: boolean;
  focusedArea:
    | 'osd-top'
    | 'osd-bottom'
    | 'chat-overlay-box'
    | 'chat-event-action'
    | 'chat-event-dismiss'
    | 'chat-scroll-paused'
    | 'chat-composer'
    | 'chat-emoji-btn'
    | 'chat-panel'
    | 'floating-pill'
    | 'top-banner'
    | 'none';
  focusedControl?:
    | 'play'
    | 'live'
    | 'volume'
    | 'chat-mode'
    | 'overlay'
    | 'quality'
    | 'back'
    | 'channels-tab'
    | 'follow'
    | 'channel-card'
    | null;
  hasFloatingPill?: boolean;
  hasChannelCardBtn?: boolean;
}

export type PlayerNavIntent =
  | { kind: 'nudge-layout' }
  | { kind: 'wake-osd' }
  | {
      kind: 'focus-target';
      target:
        | 'chat-overlay-box'
        | 'chat-event-action'
        | 'chat-scroll-paused'
        | 'chat-input'
        | 'quality'
        | 'back'
        | 'channels-tab'
        | 'follow'
        | 'channel-card'
        | 'play'
        | 'live'
        | 'volume'
        | 'overlay'
        | 'floating-pill';
    }
  | { kind: 'stay' }
  | { kind: 'spatial' };

/**
 * Unified state-machine decision for D-Pad navigation inside fullscreen PlayerView.
 */
export function resolvePlayerNavIntent(
  direction: SpatialDirection,
  state: PlayerNavSnapshot
): PlayerNavIntent {
  if (state.hasOpenModal) return { kind: 'spatial' };
  if (state.chatLayoutEditing) return { kind: 'nudge-layout' };

  // When OSD is hidden and user is not inside chat, floating pill, or top banner,
  // any D-Pad press cleanly wakes the OSD first so focus lands predictably on Play.
  if (!state.osdVisible && state.focusedArea === 'none') {
    return { kind: 'wake-osd' };
  }

  if (direction === 'ArrowUp') {
    if (state.focusedArea === 'chat-composer' || state.focusedArea === 'chat-emoji-btn') {
      if (state.isScrollPaused) {
        return { kind: 'focus-target', target: 'chat-scroll-paused' };
      }
      if (state.chatMode === 'overlay') {
        return { kind: 'focus-target', target: 'chat-overlay-box' };
      }
      if (state.hasTopChatBanner) {
        return { kind: 'focus-target', target: 'chat-event-action' };
      }
      return { kind: 'stay' };
    }
    if (state.focusedArea === 'chat-scroll-paused') {
      if (state.chatMode === 'overlay') {
        return { kind: 'focus-target', target: 'chat-overlay-box' };
      }
      if (state.hasTopChatBanner) {
        return { kind: 'focus-target', target: 'chat-event-action' };
      }
      return { kind: 'stay' };
    }
    if (state.focusedArea === 'chat-panel' && state.chatMode === 'overlay') {
      return { kind: 'focus-target', target: 'chat-overlay-box' };
    }
    if (state.focusedArea === 'chat-overlay-box') {
      if (state.hasTopChatBanner) {
        return { kind: 'focus-target', target: 'chat-event-action' };
      }
      return { kind: 'stay' };
    }
    if (state.focusedArea === 'chat-event-action' || state.focusedArea === 'chat-event-dismiss') {
      return { kind: 'stay' };
    }
  }

  if (direction === 'ArrowDown') {
    if (state.focusedArea === 'chat-event-action' || state.focusedArea === 'chat-event-dismiss') {
      if (state.chatMode === 'overlay') {
        return { kind: 'focus-target', target: 'chat-overlay-box' };
      }
      if (state.isScrollPaused) {
        return { kind: 'focus-target', target: 'chat-scroll-paused' };
      }
      return { kind: 'focus-target', target: 'chat-input' };
    }
    if (state.focusedArea === 'chat-overlay-box') {
      if (state.isScrollPaused) {
        return { kind: 'focus-target', target: 'chat-scroll-paused' };
      }
      return { kind: 'focus-target', target: 'chat-input' };
    }
    if (state.focusedArea === 'chat-scroll-paused') {
      return { kind: 'focus-target', target: 'chat-input' };
    }
  }

  if (direction === 'ArrowRight' && state.focusedArea === 'chat-overlay-box') {
    return { kind: 'stay' };
  }

  if (
    direction === 'ArrowLeft' &&
    (state.focusedArea === 'chat-event-action' ||
      state.focusedArea === 'chat-emoji-btn' ||
      state.focusedArea === 'chat-scroll-paused' ||
      state.focusedArea === 'chat-overlay-box')
  ) {
    if (state.focusedArea === 'chat-event-action') {
      return { kind: 'focus-target', target: state.hasChannelCardBtn ? 'channel-card' : 'follow' };
    }
    return { kind: 'focus-target', target: 'quality' };
  }

  if (
    direction === 'ArrowLeft' &&
    state.focusedArea === 'osd-top' &&
    state.focusedControl === 'channel-card'
  ) {
    return { kind: 'focus-target', target: 'follow' };
  }

  if (
    direction === 'ArrowRight' &&
    state.focusedArea === 'osd-top' &&
    state.focusedControl === 'follow'
  ) {
    if (state.hasChannelCardBtn) {
      return { kind: 'focus-target', target: 'channel-card' };
    }
    if (state.hasTopChatBanner) {
      return { kind: 'focus-target', target: 'chat-event-action' };
    }
    if (state.chatMode === 'overlay') {
      return { kind: 'focus-target', target: 'chat-overlay-box' };
    }
  }

  if (
    direction === 'ArrowRight' &&
    state.focusedArea === 'osd-top' &&
    state.focusedControl === 'channel-card'
  ) {
    if (state.hasTopChatBanner) {
      return { kind: 'focus-target', target: 'chat-event-action' };
    }
    if (state.chatMode === 'overlay') {
      return { kind: 'focus-target', target: 'chat-overlay-box' };
    }
  }

  if (
    direction === 'ArrowRight' &&
    state.focusedArea === 'osd-bottom' &&
    state.focusedControl === 'quality' &&
    state.chatMode === 'overlay'
  ) {
    return { kind: 'focus-target', target: 'chat-overlay-box' };
  }

  if ((direction === 'ArrowUp' || direction === 'ArrowDown') && !state.hasOpenMenu) {
    if (state.focusedArea === 'osd-top' && state.focusedControl) {
      if (
        direction === 'ArrowDown' &&
        (state.focusedControl === 'back' || state.focusedControl === 'channels-tab') &&
        state.hasFloatingPill
      ) {
        return { kind: 'focus-target', target: 'floating-pill' };
      }
      if (
        direction === 'ArrowDown' &&
        (state.focusedControl === 'follow' || state.focusedControl === 'channel-card')
      ) {
        return { kind: 'focus-target', target: 'quality' };
      }
      const mapped = resolvePlayerVerticalShortcut(direction, {
        zone: 'top-header',
        control: state.focusedControl as PlayerTopControlId,
      });
      if (mapped) {
        return { kind: 'focus-target', target: mapped.control };
      }
    }

    if (state.focusedArea === 'osd-bottom' && state.focusedControl) {
      if (
        direction === 'ArrowUp' &&
        (state.focusedControl === 'play' ||
          state.focusedControl === 'live' ||
          state.focusedControl === 'volume')
      ) {
        const mapped = resolvePlayerVerticalShortcut(direction, {
          zone: 'bottom-left',
          control: state.focusedControl as PlayerBottomLeftControlId,
        });
        if (mapped) {
          return { kind: 'focus-target', target: mapped.control };
        }
      }
      if (
        direction === 'ArrowUp' &&
        (state.focusedControl === 'chat-mode' ||
          state.focusedControl === 'overlay' ||
          state.focusedControl === 'quality')
      ) {
        if (state.chatMode === 'overlay') {
          return { kind: 'focus-target', target: 'chat-input' };
        }
        return { kind: 'focus-target', target: 'follow' };
      }
    }
  }

  return { kind: 'spatial' };
}
