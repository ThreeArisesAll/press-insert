export interface SelectionScrollRequest {
  align: "center" | "start";
}

interface ResolveElementSelectionScrollTopInput {
  rowElement: HTMLElement;
  scrollContainer: HTMLElement;
}

interface ResolveSelectionScrollRequestInput {
  index: number;
  insertionOffsets: number[];
  viewportHeight: number;
  viewportTop: number;
}

export const MIN_SCROLL_DELTA_PX = 0.5;

const clampScrollTop = (scrollTop: number, scrollHeight: number, viewportHeight: number): number =>
  Math.max(0, Math.min(scrollTop, Math.max(0, scrollHeight - viewportHeight)));

/**
 * Determine whether the selected row actually needs an imperative scroll.
 *
 * For rows that fit inside the viewport, we only scroll when any part falls
 * outside the visible bounds, and we center the row vertically. For oversized
 * rows that can never fully fit, we treat "top edge is already visible" as
 * good enough to avoid re-scrolling on every data refresh.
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

    return { align: "center" };
  }

  if (rowTop >= viewportTop && rowTop < viewportBottom) {
    return null;
  }

  return { align: "start" };
};

/**
 * Resolve the exact scrollTop needed to vertically center a rendered selected row.
 *
 * Measures the real DOM box after render to correct drift from stale estimates,
 * dynamic row size changes, and reorder/mount timing without re-scrolling rows
 * that are already fully visible.
 *
 * For rows that fit inside the viewport, the scroll target centers the row.
 * For oversized rows that can never fully fit, the top edge is used.
 */
export const resolveElementSelectionScrollTop = ({
  rowElement,
  scrollContainer,
}: ResolveElementSelectionScrollTopInput): number | null => {
  const rowRect = rowElement.getBoundingClientRect();
  const containerRect = scrollContainer.getBoundingClientRect();
  const viewportHeight = scrollContainer.clientHeight || containerRect.height;

  if (
    !Number.isFinite(rowRect.top) ||
    !Number.isFinite(rowRect.height) ||
    !Number.isFinite(containerRect.top) ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0 ||
    rowRect.height <= 0
  ) {
    return null;
  }

  const viewportTop = scrollContainer.scrollTop;
  const rowTop = viewportTop + (rowRect.top - containerRect.top);
  const rowBottom = rowTop + rowRect.height;
  const viewportBottom = viewportTop + viewportHeight;

  if (rowRect.height <= viewportHeight) {
    // Row fits in viewport — only scroll if any part is clipped
    if (rowTop >= viewportTop - MIN_SCROLL_DELTA_PX && rowBottom <= viewportBottom + MIN_SCROLL_DELTA_PX) {
      return null;
    }

    // Center the row vertically
    return clampScrollTop(rowTop - (viewportHeight - rowRect.height) / 2, scrollContainer.scrollHeight, viewportHeight);
  }

  // Oversized row — keep top edge visible if it already is
  if (rowTop >= viewportTop - MIN_SCROLL_DELTA_PX && rowTop < viewportBottom - MIN_SCROLL_DELTA_PX) {
    return null;
  }

  return clampScrollTop(rowTop, scrollContainer.scrollHeight, viewportHeight);
};
