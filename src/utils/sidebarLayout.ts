export interface SidebarFollowedCapInput {
  availableHeightPx: number;
  totalCount: number;
  rowHeightPx?: number;
  rowGapPx?: number;
  expandTabReservePx?: number;
}

export const SIDEBAR_ROW_HEIGHT_PX = 40;
export const SIDEBAR_ROW_GAP_PX = 4;
export const SIDEBAR_EXPAND_TAB_RESERVE_PX = 34;

/**
 * Computes how many followed channels can render inside the available sidebar vertical space
 * without pushing the bottom Suggestions block off-screen or clipping a row mid-card.
 */
export function computeVisibleFollowedCap({
  availableHeightPx,
  totalCount,
  rowHeightPx = SIDEBAR_ROW_HEIGHT_PX,
  rowGapPx = SIDEBAR_ROW_GAP_PX,
  expandTabReservePx = SIDEBAR_EXPAND_TAB_RESERVE_PX,
}: SidebarFollowedCapInput): number {
  if (totalCount <= 0) return 0;
  if (!Number.isFinite(availableHeightPx) || availableHeightPx <= 0) {
    return totalCount;
  }

  const pitch = Math.max(1, rowHeightPx + rowGapPx);
  const fitCountForHeight = (height: number): number => {
    if (height < rowHeightPx) return 0;
    return 1 + Math.floor((height - rowHeightPx) / pitch);
  };

  const maxWithoutTab = fitCountForHeight(availableHeightPx);
  if (totalCount <= maxWithoutTab) {
    return totalCount;
  }

  const remainingForRows = Math.max(0, availableHeightPx - expandTabReservePx);
  const maxWithTab = fitCountForHeight(remainingForRows);
  return Math.max(0, Math.min(totalCount, maxWithTab));
}
