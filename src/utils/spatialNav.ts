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
 * Horizontal moves strictly prioritize true same-row (Y-overlapping) neighbors first, then a tight
 * near-row band scaled by the smaller element height (so tall cards never hijack small footer buttons),
 * and finally an adjacent-column fallback for 2-column panels.
 *
 * Vertical moves prioritize same-column (X-overlapping) rows with strong perpendicular penalties so
 * pressing Up/Down stays aligned in the current column without skipping nearby intermediate toolbars.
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

    let bestColumnId: T | null = null;
    let bestColumnScore = Number.POSITIVE_INFINITY;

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
          verticalDist * 0.65 +
          (1 - overlapRatio) * 20 +
          Math.hypot(cx - curCx, cy - curCy) * 0.05;

        if (score < bestOverlapScore) {
          bestOverlapScore = score;
          bestOverlapId = cand.id;
        }
        continue;
      }

      // Tier 2: Tight near-row band bounded by the SMALLER item height so tall cards don't steal small row buttons
      const verticalGap = Math.max(0, r.top > current.bottom ? r.top - current.bottom : current.top - r.bottom);
      const tightRowBand = minH * 0.75 + 14;
      if (verticalDist <= tightRowBand) {
        const score = primaryGap * 1.1 + verticalGap * 2.8 + verticalDist * 0.45;
        if (score < bestNearRowScore) {
          bestNearRowScore = score;
          bestNearRowId = cand.id;
        }
        continue;
      }

      // Tier 3: Adjacent column fallback (e.g. 2-column Login or Settings panels) without jumping into unrelated headers
      const separatedHorizontally =
        direction === 'ArrowRight'
          ? r.left >= current.right + 36
          : current.left >= r.right + 36;

      if (separatedHorizontally && verticalDist <= 180) {
        const score = primaryGap * 0.9 + verticalDist * 2.4;
        if (score < bestColumnScore) {
          bestColumnScore = score;
          bestColumnId = cand.id;
        }
      }
    }

    return bestOverlapId ?? bestNearRowId ?? bestColumnId;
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

      if (enforceCone && xOverlap <= 0 && horizontalGap > Math.max(150, primaryGap * 2.4)) {
        continue;
      }

      const centerOffset = Math.abs(cx - curCx);
      const minW = Math.max(1, Math.min(current.width, r.width));
      const overlapRatio = xOverlap > 0 ? Math.min(1, xOverlap / minW) : 0;

      const score =
        xOverlap > 0
          ? primaryGap * 1.55 +
            centerOffset * 0.22 +
            (1 - overlapRatio) * 14 +
            Math.hypot(cx - curCx, cy - curCy) * 0.05
          : primaryGap * 1.55 +
            horizontalGap * 2.25 +
            centerOffset * 0.2 +
            32 +
            Math.hypot(cx - curCx, cy - curCy) * 0.05;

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
 * Selects the best entry candidate when crossing cleanly from one landmark zone to an adjacent zone
 * (e.g. Sidebar -> Main, Main -> Sidebar, Top of Main/Sidebar -> Header, Header -> Main).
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
      // Entering a side zone: strongly prefer vertical alignment and the nearest entering edge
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
        (yOverlap > 0 ? 0 : verticalGap * 2.2 + 24) +
        verticalDist * 0.85 +
        edgeDist * 0.45;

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
): { zone: 'top-header'; control: PlayerTopControlId } | { zone: 'bottom-left'; control: PlayerBottomLeftControlId } | null {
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
