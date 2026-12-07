import type { ChatOverlaySettings } from '../types/twitch';
import type { SpatialDirection } from './spatialNav';

export interface OverlayBoxPct {
  xPercent: number;
  yPercent: number;
  widthPercent: number;
  heightPercent: number;
}

export const MIN_OVERLAY_WIDTH_PCT = 12;
export const MAX_OVERLAY_WIDTH_PCT = 65;
export const MIN_OVERLAY_HEIGHT_PCT = 25;
export const MAX_OVERLAY_HEIGHT_PCT = 96;
export const OVERLAY_MARGIN_PCT = 1.5;
export const OVERLAY_MOVE_STEP_PCT = 2.5;
export const OVERLAY_RESIZE_STEP_PCT = 2.5;
export const DEFAULT_CHAT_GEOMETRY_FALLBACK = {
  widthPercent: 28,
} as const;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function clampOverlayWidth(value: unknown, fallback = 28): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return round1(Math.max(MIN_OVERLAY_WIDTH_PCT, Math.min(MAX_OVERLAY_WIDTH_PCT, num)));
}

export function clampOverlayHeight(value: unknown, fallback = 84): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return round1(Math.max(MIN_OVERLAY_HEIGHT_PCT, Math.min(MAX_OVERLAY_HEIGHT_PCT, num)));
}

export function hasCustomOverlayGeometry(
  settings: Pick<ChatOverlaySettings, 'overlayXPercent' | 'overlayYPercent' | 'overlayHeightPercent'>
): boolean {
  return (
    typeof settings.overlayXPercent === 'number' &&
    Number.isFinite(settings.overlayXPercent) &&
    typeof settings.overlayYPercent === 'number' &&
    Number.isFinite(settings.overlayYPercent) &&
    typeof settings.overlayHeightPercent === 'number' &&
    Number.isFinite(settings.overlayHeightPercent)
  );
}

export function clampOverlayBox(box: OverlayBoxPct): OverlayBoxPct {
  const widthPercent = clampOverlayWidth(box.widthPercent, 28);
  const heightPercent = clampOverlayHeight(box.heightPercent, 84);
  const maxX = Math.max(OVERLAY_MARGIN_PCT, 100 - OVERLAY_MARGIN_PCT - widthPercent);
  const maxY = Math.max(OVERLAY_MARGIN_PCT, 100 - OVERLAY_MARGIN_PCT - heightPercent);
  const xPercent = round1(Math.max(OVERLAY_MARGIN_PCT, Math.min(maxX, box.xPercent)));
  const yPercent = round1(Math.max(OVERLAY_MARGIN_PCT, Math.min(maxY, box.yPercent)));
  return {
    xPercent,
    yPercent,
    widthPercent,
    heightPercent,
  };
}

export function getResolvedOverlayBox(settings: ChatOverlaySettings): OverlayBoxPct | null {
  if (!hasCustomOverlayGeometry(settings)) return null;
  return clampOverlayBox({
    xPercent: settings.overlayXPercent!,
    yPercent: settings.overlayYPercent!,
    widthPercent: settings.widthPercent,
    heightPercent: settings.overlayHeightPercent!,
  });
}

export function measureOverlayBoxFromElements(
  panelEl: HTMLElement | null,
  containerEl: HTMLElement | null,
  fallbackWidthPercent: number
): OverlayBoxPct {
  const clampedWidth = clampOverlayWidth(fallbackWidthPercent, 28);
  if (panelEl && containerEl) {
    const cRect = containerEl.getBoundingClientRect();
    const pRect = panelEl.getBoundingClientRect();
    if (cRect.width > 0 && cRect.height > 0 && pRect.width > 0 && pRect.height > 0) {
      return clampOverlayBox({
        xPercent: ((pRect.left - cRect.left) / cRect.width) * 100,
        yPercent: ((pRect.top - cRect.top) / cRect.height) * 100,
        widthPercent: (pRect.width / cRect.width) * 100,
        heightPercent: (pRect.height / cRect.height) * 100,
      });
    }
  }
  return clampOverlayBox({
    xPercent: 100 - OVERLAY_MARGIN_PCT - clampedWidth,
    yPercent: 2.2,
    widthPercent: clampedWidth,
    heightPercent: 84,
  });
}

export function moveOverlayBox(box: OverlayBoxPct, dxPct: number, dyPct: number): OverlayBoxPct {
  return clampOverlayBox({
    ...box,
    xPercent: box.xPercent + dxPct,
    yPercent: box.yPercent + dyPct,
  });
}

export function resizeOverlayBox(box: OverlayBoxPct, dwPct: number, dhPct: number): OverlayBoxPct {
  const nextWidth = clampOverlayWidth(box.widthPercent + dwPct, box.widthPercent);
  const nextHeight = clampOverlayHeight(box.heightPercent + dhPct, box.heightPercent);
  let nextX = box.xPercent;
  let nextY = box.yPercent;

  if (nextX + nextWidth > 100 - OVERLAY_MARGIN_PCT) {
    nextX = 100 - OVERLAY_MARGIN_PCT - nextWidth;
  }
  if (nextY + nextHeight > 100 - OVERLAY_MARGIN_PCT) {
    nextY = 100 - OVERLAY_MARGIN_PCT - nextHeight;
  }

  return clampOverlayBox({
    xPercent: nextX,
    yPercent: nextY,
    widthPercent: nextWidth,
    heightPercent: nextHeight,
  });
}

export function stepOverlayBoxByDirection(
  box: OverlayBoxPct,
  direction: SpatialDirection,
  mode: 'move' | 'resize'
): OverlayBoxPct {
  if (mode === 'move') {
    switch (direction) {
      case 'ArrowLeft':
        return moveOverlayBox(box, -OVERLAY_MOVE_STEP_PCT, 0);
      case 'ArrowRight':
        return moveOverlayBox(box, OVERLAY_MOVE_STEP_PCT, 0);
      case 'ArrowUp':
        return moveOverlayBox(box, 0, -OVERLAY_MOVE_STEP_PCT);
      case 'ArrowDown':
        return moveOverlayBox(box, 0, OVERLAY_MOVE_STEP_PCT);
    }
  }

  switch (direction) {
    case 'ArrowLeft':
      return resizeOverlayBox(box, -OVERLAY_RESIZE_STEP_PCT, 0);
    case 'ArrowRight':
      return resizeOverlayBox(box, OVERLAY_RESIZE_STEP_PCT, 0);
    case 'ArrowUp':
      return resizeOverlayBox(box, 0, -OVERLAY_RESIZE_STEP_PCT);
    case 'ArrowDown':
      return resizeOverlayBox(box, 0, OVERLAY_RESIZE_STEP_PCT);
  }
}

export function isTopRightOverlayCollision(settings: ChatOverlaySettings): boolean {
  if (settings.mode !== 'overlay') return false;
  const resolved = getResolvedOverlayBox(settings);
  if (!resolved) return true;
  return resolved.yPercent < 14 && resolved.xPercent + resolved.widthPercent > 58;
}

/**
 * When the lower transport OSD bar is visible (`osdVisible === true`), caps a custom-positioned
 * chat overlay box's bottom edge to clear the lower bar (default ~96px) without mutating
 * the user's saved geometry, restoring full height immediately once OSD hides.
 */
export function applyOsdClearanceToOverlayBox(
  box: OverlayBoxPct,
  osdVisible: boolean,
  stageHeightPx = 1080,
  bottomBarPx = 96
): OverlayBoxPct {
  if (!osdVisible || stageHeightPx <= 0) {
    return box;
  }
  const bottomBarPct = (bottomBarPx / stageHeightPx) * 100;
  const maxBottomPct = Math.max(box.yPercent + 20, 100 - bottomBarPct);
  if (box.yPercent + box.heightPercent <= maxBottomPct) {
    return box;
  }
  return {
    ...box,
    heightPercent: round1(Math.max(20, maxBottomPct - box.yPercent)),
  };
}

