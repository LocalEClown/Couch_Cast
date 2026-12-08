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
