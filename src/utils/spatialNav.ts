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
 * Uses strict row matching for horizontal moves (with a same-band side-column fallback for 2-column layouts),
 * and prioritizes nearby vertical rows so intervening tab bars and toolbars are never skipped.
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
    let bestSameRowId: T | null = null;
    let bestSameRowScore = Number.POSITIVE_INFINITY;

    let bestColumnId: T | null = null;
    let bestColumnScore = Number.POSITIVE_INFINITY;

    for (const cand of candidates) {
      const r = cand.rect;
      if (r.width <= 0 || r.height <= 0) continue;

      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;

      if (direction === 'ArrowRight' && cx <= curCx + EPSILON) continue;
      if (direction === 'ArrowLeft' && cx >= curCx - EPSILON) continue;

      const primaryDelta =
        direction === 'ArrowRight'
          ? r.left >= current.right - EPSILON
            ? r.left - current.right
            : cx - curCx
          : current.left >= r.right - EPSILON
            ? current.left - r.right
            : curCx - cx;

      const yOverlap = Math.min(current.bottom, r.bottom) - Math.max(current.top, r.top);
      const verticalDist = Math.abs(cy - curCy);
      const maxRowBand = Math.max(current.height, r.height) * 0.75 + 12;

      if (yOverlap > 0 || verticalDist <= maxRowBand) {
        const secondaryPenalty = yOverlap > 0 ? verticalDist * 0.45 : verticalDist * 2.5;
        const score =
          Math.max(0, primaryDelta) * 1.15 +
          secondaryPenalty +
          Math.hypot(cx - curCx, cy - curCy) * 0.1;

        if (score < bestSameRowScore) {
          bestSameRowScore = score;
          bestSameRowId = cand.id;
        }
        continue;
      }

      // Adjacent column fallback (e.g. 2-column Login or Settings panels) without jumping into unrelated headers/rows
      const separatedHorizontally =
        direction === 'ArrowRight'
          ? r.left >= current.right + 36
          : current.left >= r.right + 36;

      if (separatedHorizontally && verticalDist <= 180) {
        const score = Math.max(0, primaryDelta) * 0.9 + verticalDist * 2.2;
        if (score < bestColumnScore) {
          bestColumnScore = score;
          bestColumnId = cand.id;
        }
      }
    }

    return bestSameRowId ?? bestColumnId;
  }

  const pickVerticalBest = (strictVerticalEdge: boolean): T | null => {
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

      const primaryDelta =
        direction === 'ArrowDown'
          ? Math.max(0, r.top >= current.bottom - EPSILON ? r.top - current.bottom : cy - curCy)
          : Math.max(0, current.top >= r.bottom - EPSILON ? current.top - r.bottom : curCy - cy);

      const xOverlap = Math.min(current.right, r.right) - Math.max(current.left, r.left);
      const horizontalDist =
        xOverlap > 0
          ? 0
          : cx < current.left
            ? current.left - r.right > 0
              ? current.left - r.right
              : current.left - cx
            : r.left - current.right > 0
              ? r.left - current.right
              : cx - current.right;

      const centerOffset = Math.abs(cx - curCx);
      const hasPerpendicularOverlap = xOverlap > 0;
      const secondaryDelta = hasPerpendicularOverlap
        ? centerOffset * 0.28
        : horizontalDist * 0.95 + centerOffset * 0.25;

      const score =
        primaryDelta * 1.9 +
        secondaryDelta +
        Math.hypot(cx - curCx, cy - curCy) * 0.08;

      if (score < bestScore) {
        bestScore = score;
        bestId = cand.id;
      }
    }

    return bestId;
  };

  return pickVerticalBest(true) ?? pickVerticalBest(false);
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

