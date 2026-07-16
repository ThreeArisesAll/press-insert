import { useCallback, useEffect, useRef } from "react";
import { type ListImperativeAPI } from "react-window";
import { useResolvedElement } from "../../hooks/useResolvedElement";
import {
  MIN_SCROLL_DELTA_PX,
  resolveElementSelectionScrollTop,
  resolveSelectionScrollRequest,
} from "./selectionScroll";

interface UseSelectionScrollSyncParams {
  libraryId: number;
  sortedContentsLength: number;
  contentIdToSortedIndex: Map<number, number>;
  insertionOffsets: number[];
  height: number;
  scrollTargetId: number | null;
  lastAddedContentId: number | null;
  clearLastAddedContentId: () => void;
}

interface UseSelectionScrollSyncReturn {
  listRef: React.MutableRefObject<ListImperativeAPI | null>;
  scrollContainer: HTMLElement | null;
  handleRowsRendered: (
    visibleRows: { startIndex: number; stopIndex: number },
    allRows: { startIndex: number; stopIndex: number },
  ) => void;
}

/**
 * Selection scroll synchronization hook
 *
 * Manages scroll coordination to keep the selected content item visible.
 * Handles requestAnimationFrame-based retry logic for virtualized lists
 * where rows may not be rendered immediately.
 */
export function useSelectionScrollSync({
  libraryId,
  sortedContentsLength,
  contentIdToSortedIndex,
  insertionOffsets,
  height,
  scrollTargetId,
  lastAddedContentId,
  clearLastAddedContentId,
}: UseSelectionScrollSyncParams): UseSelectionScrollSyncReturn {
  const listRef = useRef<ListImperativeAPI | null>(null);
  const scrollContainer = useResolvedElement(
    useCallback(() => {
      const element = listRef.current?.element ?? null;
      return element?.isConnected ? element : null;
    }, []),
    [libraryId, sortedContentsLength],
    { clearOnChange: libraryId },
  );
  const selectionScrollFrameRef = useRef<number | null>(null);
  const pendingSelectionScrollRef = useRef<{ contentId: number; index: number } | null>(null);
  const prevScrollTargetRef = useRef<{ contentId: number; index: number } | null>(null);
  const renderedRowRangeRef = useRef({
    visibleStartIndex: -1,
    visibleStopIndex: -1,
    overscanStartIndex: -1,
    overscanStopIndex: -1,
  });

  const cancelPendingSelectionScrollCorrection = useCallback(() => {
    if (selectionScrollFrameRef.current !== null) {
      cancelAnimationFrame(selectionScrollFrameRef.current);
      selectionScrollFrameRef.current = null;
    }
  }, []);

  const reconcileRenderedSelectionVisibility = useCallback(
    (contentId: number): "missing" | "visible" | "scrolled" => {
      if (!scrollContainer?.isConnected) {
        return "missing";
      }

      const selectedRow = scrollContainer.querySelector<HTMLElement>(`[data-content-id="${contentId}"]`);
      if (!selectedRow) {
        return "missing";
      }

      const rowRect = selectedRow.getBoundingClientRect();
      const containerRect = scrollContainer.getBoundingClientRect();
      const viewportHeight = scrollContainer.clientHeight || containerRect.height;
      if (rowRect.height <= 0 || viewportHeight <= 0) {
        return "missing";
      }

      const nextScrollTop = resolveElementSelectionScrollTop({ rowElement: selectedRow, scrollContainer });

      if (nextScrollTop === null) {
        return "visible";
      }

      if (Math.abs(scrollContainer.scrollTop - nextScrollTop) < MIN_SCROLL_DELTA_PX) {
        return "visible";
      }

      if (typeof scrollContainer.scrollTo === "function") {
        scrollContainer.scrollTo({ top: nextScrollTop, behavior: "auto" });
      } else {
        scrollContainer.scrollTop = nextScrollTop;
      }

      return "scrolled";
    },
    [scrollContainer],
  );

  const scheduleSelectionVisibilityCorrection = useCallback(
    (contentId: number) => {
      cancelPendingSelectionScrollCorrection();

      let attempts = 0;
      const maxAttempts = 4;

      const runCorrection = () => {
        selectionScrollFrameRef.current = null;

        const pending = pendingSelectionScrollRef.current;
        if (!pending || pending.contentId !== contentId) {
          return;
        }

        const result = reconcileRenderedSelectionVisibility(contentId);
        if (result !== "missing") {
          pendingSelectionScrollRef.current = null;
          return;
        }

        if (attempts >= maxAttempts) {
          pendingSelectionScrollRef.current = null;
          return;
        }

        attempts += 1;
        selectionScrollFrameRef.current = requestAnimationFrame(runCorrection);
      };

      selectionScrollFrameRef.current = requestAnimationFrame(runCorrection);
    },
    [cancelPendingSelectionScrollCorrection, reconcileRenderedSelectionVisibility],
  );

  const resolveMissingSelectionRenderAlign = useCallback((index: number): "auto" | "center" => {
    const { visibleStartIndex, visibleStopIndex, overscanStartIndex, overscanStopIndex } = renderedRowRangeRef.current;

    if (visibleStartIndex < 0 || visibleStopIndex < 0) {
      return "center";
    }

    if (index < overscanStartIndex || index > overscanStopIndex) {
      return "center";
    }

    return "auto";
  }, []);

  const requestSelectionRowRender = useCallback(
    (contentId: number, index: number, alignOverride?: "auto" | "center" | "start") => {
      let align: "auto" | "center" | "start";
      if (alignOverride) {
        align = alignOverride;
      } else {
        const scrollRequest = resolveSelectionScrollRequest({
          index,
          insertionOffsets,
          viewportHeight: scrollContainer?.clientHeight ?? height,
          viewportTop: scrollContainer?.scrollTop ?? 0,
        });
        align = scrollRequest?.align ?? resolveMissingSelectionRenderAlign(index);
      }

      listRef.current?.scrollToRow({ index, align, behavior: "auto" });

      scheduleSelectionVisibilityCorrection(contentId);
    },
    [
      height,
      insertionOffsets,
      resolveMissingSelectionRenderAlign,
      scheduleSelectionVisibilityCorrection,
      scrollContainer,
    ],
  );

  const handleRowsRendered = useCallback(
    (visibleRows: { startIndex: number; stopIndex: number }, allRows: { startIndex: number; stopIndex: number }) => {
      renderedRowRangeRef.current = {
        visibleStartIndex: visibleRows.startIndex,
        visibleStopIndex: visibleRows.stopIndex,
        overscanStartIndex: allRows.startIndex,
        overscanStopIndex: allRows.stopIndex,
      };

      const pendingSelectionScroll = pendingSelectionScrollRef.current;
      if (!pendingSelectionScroll) {
        return;
      }

      if (pendingSelectionScroll.index < allRows.startIndex || pendingSelectionScroll.index > allRows.stopIndex) {
        requestSelectionRowRender(pendingSelectionScroll.contentId, pendingSelectionScroll.index);
        return;
      }

      const result = reconcileRenderedSelectionVisibility(pendingSelectionScroll.contentId);
      if (result === "visible") {
        pendingSelectionScrollRef.current = null;
        cancelPendingSelectionScrollCorrection();
        return;
      }

      if (result === "scrolled") {
        scheduleSelectionVisibilityCorrection(pendingSelectionScroll.contentId);
        return;
      }

      scheduleSelectionVisibilityCorrection(pendingSelectionScroll.contentId);
    },
    [
      cancelPendingSelectionScrollCorrection,
      requestSelectionRowRender,
      reconcileRenderedSelectionVisibility,
      scheduleSelectionVisibilityCorrection,
    ],
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cancelPendingSelectionScrollCorrection();
    };
  }, [cancelPendingSelectionScrollCorrection]);

  // Keep the selected row visible without re-scrolling rows that are already fully in view
  useEffect(() => {
    cancelPendingSelectionScrollCorrection();

    if (scrollTargetId === null) {
      pendingSelectionScrollRef.current = null;
      prevScrollTargetRef.current = null;
      return;
    }

    const selectedIndex = contentIdToSortedIndex.get(scrollTargetId) ?? -1;
    if (selectedIndex === -1) {
      pendingSelectionScrollRef.current = null;
      prevScrollTargetRef.current = null;
      return;
    }

    // Only scroll when the selection actually changed — not when derived data
    // (e.g. star toggle re-sorts the list, changing indices without user intent)
    const prev = prevScrollTargetRef.current;
    if (prev && prev.contentId === scrollTargetId) {
      pendingSelectionScrollRef.current = null;
      return;
    }
    prevScrollTargetRef.current = { contentId: scrollTargetId, index: selectedIndex };

    pendingSelectionScrollRef.current = { contentId: scrollTargetId, index: selectedIndex };

    const renderedSelectionVisibility = reconcileRenderedSelectionVisibility(scrollTargetId);
    if (renderedSelectionVisibility !== "missing") {
      if (renderedSelectionVisibility === "visible") {
        pendingSelectionScrollRef.current = null;
      }
      return;
    }

    const scrollRequest = resolveSelectionScrollRequest({
      index: selectedIndex,
      insertionOffsets,
      viewportHeight: scrollContainer?.clientHeight ?? height,
      viewportTop: scrollContainer?.scrollTop ?? 0,
    });

    requestSelectionRowRender(scrollTargetId, selectedIndex, scrollRequest?.align);
  }, [
    cancelPendingSelectionScrollCorrection,
    contentIdToSortedIndex,
    height,
    insertionOffsets,
    reconcileRenderedSelectionVisibility,
    requestSelectionRowRender,
    scrollContainer,
    scrollTargetId,
  ]);

  // Scroll to last added content
  useEffect(() => {
    if (lastAddedContentId === null) return;

    const index = contentIdToSortedIndex.get(lastAddedContentId) ?? -1;
    if (index === -1) return;

    listRef.current?.scrollToRow({ index, align: "center" });

    clearLastAddedContentId();
  }, [lastAddedContentId, contentIdToSortedIndex, clearLastAddedContentId]);

  return { listRef, scrollContainer, handleRowsRendered };
}
