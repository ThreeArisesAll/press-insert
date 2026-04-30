export interface SelectionScrollRequest {
  align: "auto" | "start";
  behavior: "smooth";
}

interface ResolveSelectionScrollRequestInput {
  index: number;
  insertionOffsets: number[];
  viewportHeight: number;
  viewportTop: number;
}

/**
 * Determine whether the selected row actually needs an imperative scroll.
 *
 * For rows that fit inside the viewport, we only scroll when any part falls
 * outside the visible bounds. For oversized rows that can never fully fit,
 * we treat "top edge is already visible" as good enough to avoid re-scrolling
 * on every data refresh.
 */
export const resolveSelectionScrollRequest = ({
  index,
  insertionOffsets,
  viewportHeight,
  viewportTop,
}: ResolveSelectionScrollRequestInput): SelectionScrollRequest | null => {
  if (index < 0 || viewportHeight <= 0 || index + 1 >= insertionOffsets.length) {
    return null;
  }

  const rowTop = insertionOffsets[index];
  const rowBottom = insertionOffsets[index + 1];

  if (!Number.isFinite(rowTop) || !Number.isFinite(rowBottom) || rowBottom <= rowTop) {
    return null;
  }

  const viewportBottom = viewportTop + viewportHeight;
  const rowHeight = rowBottom - rowTop;

  if (rowHeight <= viewportHeight) {
    if (rowTop >= viewportTop && rowBottom <= viewportBottom) {
      return null;
    }

    return {
      align: "auto",
      behavior: "smooth",
    };
  }

  if (rowTop >= viewportTop && rowTop < viewportBottom) {
    return null;
  }

  return {
    align: "start",
    behavior: "smooth",
  };
};
