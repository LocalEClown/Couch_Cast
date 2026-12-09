export interface PipPosition {
  /** Normalized horizontal position across available safe viewport travel [0 = left, 1 = right] */
  xRatio: number;
  /** Normalized vertical position across available safe viewport travel [0 = top, 1 = bottom] */
  yRatio: number;
  /** Optional size scale multiplier for the mini-player [0.7 .. 1.65], default 1 */
  scale?: number;
}

export interface PipSidebarLayoutState {
  showSidebar: boolean;
  minimized?: boolean;
  widthPx: number;
}

export const DEFAULT_PIP_SCALE = 1;
export const MIN_PIP_SCALE = 0.7;
export const MAX_PIP_SCALE = 1.65;

/** Default PiP placement: bottom-left corner */
export const DEFAULT_PIP_POSITION: PipPosition = {
  xRatio: 0,
  yRatio: 1,
  scale: DEFAULT_PIP_SCALE,
};

export const PIP_EDGE_MARGIN_PX = 20;
const PIP_FOOTER_HEIGHT_PX = 48;
export const PIP_MINIMIZED_SIDEBAR_WIDTH_PX = 76;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function clampPipScale(scale: number | undefined | null): number {
  if (typeof scale !== 'number' || !Number.isFinite(scale)) {
    return DEFAULT_PIP_SCALE;
  }
  return Math.round(Math.max(MIN_PIP_SCALE, Math.min(MAX_PIP_SCALE, scale)) * 100) / 100;
}

export function resolvePipSidebarInsetPx(
  sidebar: PipSidebarLayoutState | null | undefined,
  viewportWidth: number
): number {
  if (!sidebar || !sidebar.showSidebar || viewportWidth < 1024) {
    return 0;
  }
  if (sidebar.minimized) {
    return PIP_MINIMIZED_SIDEBAR_WIDTH_PX;
  }
  const width = Number(sidebar.widthPx);
  return Number.isFinite(width) && width > 0 ? Math.round(width) : 280;
}

export function sanitizePipPosition(raw: unknown): PipPosition | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  const x = Number(candidate.xRatio);
  const y = Number(candidate.yRatio);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const rawScale = candidate.scale !== undefined ? Number(candidate.scale) : undefined;
  const scale =
    rawScale !== undefined && Number.isFinite(rawScale) ? clampPipScale(rawScale) : undefined;
  return scale !== undefined && scale !== DEFAULT_PIP_SCALE
    ? {
        xRatio: clamp01(x),
        yRatio: clamp01(y),
        scale,
      }
    : {
        xRatio: clamp01(x),
        yRatio: clamp01(y),
      };
}

export function computePipDimensions(
  viewportWidth: number,
  scale = DEFAULT_PIP_SCALE,
  leftInsetPx = 0
): {
  width: number;
  height: number;
  scale: number;
} {
  const safeVw = Math.max(320, viewportWidth);
  const baseWidth = safeVw >= 640 ? 360 : Math.min(340, Math.max(240, safeVw - 32));
  const clampedScale = clampPipScale(scale);
  const maxAllowedWidth = Math.max(
    240,
    safeVw - Math.max(0, leftInsetPx) - PIP_EDGE_MARGIN_PX * 2
  );
  const width = Math.min(
    maxAllowedWidth,
    Math.max(220, Math.round(baseWidth * clampedScale))
  );
  const videoHeight = Math.round((width * 9) / 16);
  return {
    width,
    height: videoHeight + PIP_FOOTER_HEIGHT_PX,
    scale: clampedScale,
  };
}

export function resolvePipBounds(params: {
  viewportWidth: number;
  viewportHeight: number;
  position?: PipPosition | null;
  leftInsetPx?: number;
}): {
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
} {
  const pos = params.position ?? DEFAULT_PIP_POSITION;
  const leftInsetPx = Math.max(0, Math.round(params.leftInsetPx ?? 0));
  const dims = computePipDimensions(params.viewportWidth, pos.scale, leftInsetPx);

  const minLeft = leftInsetPx + PIP_EDGE_MARGIN_PX;
  const maxLeft = Math.max(
    minLeft,
    params.viewportWidth - dims.width - PIP_EDGE_MARGIN_PX
  );
  const minTop = PIP_EDGE_MARGIN_PX;
  const maxTop = Math.max(
    minTop,
    params.viewportHeight - dims.height - PIP_EDGE_MARGIN_PX
  );

  const left = Math.round(minLeft + clamp01(pos.xRatio) * (maxLeft - minLeft));
  const top = Math.round(minTop + clamp01(pos.yRatio) * (maxTop - minTop));

  return {
    left,
    top,
    width: dims.width,
    height: dims.height,
    scale: dims.scale,
  };
}

export function pipPixelsToRatio(params: {
  leftPx: number;
  topPx: number;
  viewportWidth: number;
  viewportHeight: number;
  scale?: number;
  leftInsetPx?: number;
}): PipPosition {
  const leftInsetPx = Math.max(0, Math.round(params.leftInsetPx ?? 0));
  const dims = computePipDimensions(params.viewportWidth, params.scale, leftInsetPx);
  const minLeft = leftInsetPx + PIP_EDGE_MARGIN_PX;
  const maxLeft = Math.max(
    minLeft,
    params.viewportWidth - dims.width - PIP_EDGE_MARGIN_PX
  );
  const minTop = PIP_EDGE_MARGIN_PX;
  const maxTop = Math.max(
    minTop,
    params.viewportHeight - dims.height - PIP_EDGE_MARGIN_PX
  );

  const spanX = maxLeft - minLeft;
  const spanY = maxTop - minTop;

  const xRatio = spanX > 0 ? clamp01((params.leftPx - minLeft) / spanX) : 0;
  const yRatio = spanY > 0 ? clamp01((params.topPx - minTop) / spanY) : 1;
  const scale = clampPipScale(params.scale);

  return scale !== DEFAULT_PIP_SCALE ? { xRatio, yRatio, scale } : { xRatio, yRatio };
}

export function stepPipPositionByDirection(
  current: PipPosition | null | undefined,
  direction: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
  stepRatio = 0.08
): PipPosition {
  const base = current ?? DEFAULT_PIP_POSITION;
  let x = base.xRatio;
  let y = base.yRatio;

  if (direction === 'ArrowLeft') x -= stepRatio;
  else if (direction === 'ArrowRight') x += stepRatio;
  else if (direction === 'ArrowUp') y -= stepRatio;
  else if (direction === 'ArrowDown') y += stepRatio;

  const scale = clampPipScale(base.scale);
  return scale !== DEFAULT_PIP_SCALE
    ? {
        xRatio: clamp01(x),
        yRatio: clamp01(y),
        scale,
      }
    : {
        xRatio: clamp01(x),
        yRatio: clamp01(y),
      };
}

export function stepPipScale(
  current: PipPosition | null | undefined,
  deltaScale: number
): PipPosition {
  const base = current ?? DEFAULT_PIP_POSITION;
  const nextScale = clampPipScale((base.scale ?? DEFAULT_PIP_SCALE) + deltaScale);
  return {
    xRatio: clamp01(base.xRatio),
    yRatio: clamp01(base.yRatio),
    scale: nextScale,
  };
}
