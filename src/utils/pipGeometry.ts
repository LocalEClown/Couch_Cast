import type { SpatialDirection } from './spatialNav';

export interface PipPosition {
  /** Normalized horizontal travel fraction: 0 = left edge, 1 = right edge */
  xRatio: number;
  /** Normalized vertical travel fraction: 0 = top edge, 1 = bottom edge */
  yRatio: number;
}

export interface PipBounds {
  width: number;
  height: number;
  left: number;
  top: number;
  maxLeft: number;
  maxTop: number;
}

export const PIP_EDGE_MARGIN_PX = 20;

export const DEFAULT_PIP_POSITION: PipPosition = {
  xRatio: 0,
  yRatio: 1,
};

export function clamp01(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

export function sanitizePipPosition(raw: unknown): PipPosition | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<PipPosition>;
  if (
    typeof rec.xRatio !== 'number' ||
    !Number.isFinite(rec.xRatio) ||
    typeof rec.yRatio !== 'number' ||
    !Number.isFinite(rec.yRatio)
  ) {
    return null;
  }
  return {
    xRatio: clamp01(rec.xRatio, 0),
    yRatio: clamp01(rec.yRatio, 1),
  };
}

export function getPipDimensionsForViewport(viewportWidth: number): {
  width: number;
  height: number;
} {
  const isSmUp = viewportWidth >= 640;
  const baseWidth = isSmUp ? 376 : 336;
  const baseHeight = isSmUp ? 268 : 244;
  const maxAllowedWidth = Math.max(220, viewportWidth - PIP_EDGE_MARGIN_PX * 2);
  const width = Math.min(baseWidth, maxAllowedWidth);
  return {
    width,
    height: baseHeight,
  };
}

/**
 * Resolves clamped pixel coordinates for the mini player PiP window.
 * Defaults cleanly to bottom-left (`xRatio = 0`, `yRatio = 1`).
 */
export function resolvePipBounds(params: {
  viewportWidth: number;
  viewportHeight: number;
  position: PipPosition | null | undefined;
}): PipBounds {
  const vw = Math.max(320, params.viewportWidth);
  const vh = Math.max(280, params.viewportHeight);
  const { width, height } = getPipDimensionsForViewport(vw);
  const minLeft = PIP_EDGE_MARGIN_PX;
  const minTop = PIP_EDGE_MARGIN_PX;
  const maxLeft = Math.max(minLeft, vw - width - PIP_EDGE_MARGIN_PX);
  const maxTop = Math.max(minTop, vh - height - PIP_EDGE_MARGIN_PX);

  const pos = params.position ?? DEFAULT_PIP_POSITION;
  const xRatio = clamp01(pos.xRatio, DEFAULT_PIP_POSITION.xRatio);
  const yRatio = clamp01(pos.yRatio, DEFAULT_PIP_POSITION.yRatio);

  const left = Math.round(minLeft + (maxLeft - minLeft) * xRatio);
  const top = Math.round(minTop + (maxTop - minTop) * yRatio);

  return {
    width,
    height,
    left,
    top,
    maxLeft,
    maxTop,
  };
}

/**
 * Converts pointer-dragged pixel coordinates back into normalized clamped viewport ratios.
 */
export function pipPixelsToRatio(params: {
  leftPx: number;
  topPx: number;
  viewportWidth: number;
  viewportHeight: number;
}): PipPosition {
  const vw = Math.max(320, params.viewportWidth);
  const vh = Math.max(280, params.viewportHeight);
  const { width, height } = getPipDimensionsForViewport(vw);
  const minLeft = PIP_EDGE_MARGIN_PX;
  const minTop = PIP_EDGE_MARGIN_PX;
  const maxLeft = Math.max(minLeft, vw - width - PIP_EDGE_MARGIN_PX);
  const maxTop = Math.max(minTop, vh - height - PIP_EDGE_MARGIN_PX);

  const travelX = maxLeft - minLeft;
  const travelY = maxTop - minTop;

  const clampedLeft = Math.max(minLeft, Math.min(maxLeft, params.leftPx));
  const clampedTop = Math.max(minTop, Math.min(maxTop, params.topPx));

  return {
    xRatio: travelX > 0 ? clamp01((clampedLeft - minLeft) / travelX, 0) : 0,
    yRatio: travelY > 0 ? clamp01((clampedTop - minTop) / travelY, 1) : 1,
  };
}

export function stepPipPositionByDirection(
  current: PipPosition | null | undefined,
  direction: SpatialDirection,
  step = 0.12
): PipPosition {
  const base = current ?? DEFAULT_PIP_POSITION;
  let { xRatio, yRatio } = base;
  switch (direction) {
    case 'ArrowLeft':
      xRatio = clamp01(xRatio - step, 0);
      break;
    case 'ArrowRight':
      xRatio = clamp01(xRatio + step, 0);
      break;
    case 'ArrowUp':
      yRatio = clamp01(yRatio - step, 1);
      break;
    case 'ArrowDown':
      yRatio = clamp01(yRatio + step, 1);
      break;
  }
  return { xRatio, yRatio };
}
