export interface SelectionScrollRequest {
  align: "auto" | "start";
  behavior: "smooth";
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

const MIN_SCROLL_DELTA_PX = 0.5;

const clampScrollTop = (
  scrollTop: number,
  scrollHeight: number,
  viewportHeight: number
): number => {
  if (!Number.isFinite(scrollTop)) {
    return 0;
  }

  if (!Number.isFinite(scrollHeight) || scrollHeight <= 0 || viewportHeight <= 0) {
    return Math.max(0, scrollTop);
  }

  const maxScrollTop = Math.max(0, scrollHeight - viewportHeight);
  return Math.max(0, Math.min(scrollTop, maxScrollTop));
};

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

/**
 * Resolve the exact scrollTop needed to fully reveal a rendered selected row.
 *
 * This complements the virtual-list index-based scroll heuristic by measuring
 * the real DOM box after render. It corrects drift from stale estimates,
 * dynamic row size changes, and reorder/mount timing without re-scrolling rows
 * that are already acceptably visible.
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
    if (rowTop < viewportTop - MIN_SCROLL_DELTA_PX) {
      return clampScrollTop(rowTop, scrollContainer.scrollHeight, viewportHeight);
    }

    if (rowBottom > viewportBottom + MIN_SCROLL_DELTA_PX) {
      return clampScrollTop(
        rowBottom - viewportHeight,
        scrollContainer.scrollHeight,
        viewportHeight
      );
    }

    return null;
  }

  if (
    rowTop >= viewportTop - MIN_SCROLL_DELTA_PX &&
    rowTop < viewportBottom - MIN_SCROLL_DELTA_PX
  ) {
    return null;
  }

  return clampScrollTop(rowTop, scrollContainer.scrollHeight, viewportHeight);
};
