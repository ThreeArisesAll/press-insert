import { useCallback, useEffect, useRef } from "react";
import { type ListImperativeAPI } from "react-window";
import { useResolvedElement } from "../../hooks/useResolvedElement";
import { resolveElementSelectionScrollTop, resolveSelectionScrollRequest } from "./selectionScroll";
import type { Content } from "../../types";

interface UseSelectionScrollSyncParams {
  libraryId: number;
  sortedContentsLength: number;
  contentIdToSortedIndex: Map<number, number>;
  insertionOffsets: number[];
  height: number;
  selectedContentId: number | null;
  lastAddedContentId: number | null;
  clearLastAddedContentId: () => void;
}

interface UseSelectionScrollSyncReturn {
  listRef: React.MutableRefObject<ListImperativeAPI | null>;
  resolveActiveScrollContainer: () => HTMLElement | null;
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
  selectedContentId,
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
  const selectionScrollProgressFrameRef = useRef<number | null>(null);
  const pendingSelectionScrollRef = useRef<{ contentId: number; index: number } | null>(null);
  const renderedRowRangeRef = useRef({
    visibleStartIndex: -1,
    visibleStopIndex: -1,
    overscanStartIndex: -1,
    overscanStopIndex: -1,
  });

  const resolveActiveScrollContainer = useCallback(() => {
    if (scrollContainer?.isConnected) {
      scrollContainer.dataset.contentScroll = "";
      return scrollContainer;
    }
    const listElement = listRef.current?.element ?? null;
    if (listElement?.isConnected) {
      listElement.dataset.contentScroll = "";
    }
    return listElement?.isConnected ? listElement : null;
  }, [scrollContainer]);

  const cancelPendingSelectionScrollCorrection = useCallback(() => {
    if (selectionScrollFrameRef.current !== null) {
      cancelAnimationFrame(selectionScrollFrameRef.current);
      selectionScrollFrameRef.current = null;
    }
  }, []);

  const cancelPendingSelectionScrollProgressCheck = useCallback(() => {
    if (selectionScrollProgressFrameRef.current !== null) {
      cancelAnimationFrame(selectionScrollProgressFrameRef.current);
      selectionScrollProgressFrameRef.current = null;
    }
  }, []);

  const reconcileRenderedSelectionVisibility = useCallback(
    (contentId: number): "missing" | "visible" | "scrolled" => {
      const activeScrollContainer = resolveActiveScrollContainer();
      if (!activeScrollContainer) {
        return "missing";
      }

      const selectedRow = activeScrollContainer.querySelector<HTMLElement>(`[data-content-id="${contentId}"]`);
      if (!selectedRow) {
        return "missing";
      }

      const rowRect = selectedRow.getBoundingClientRect();
      const containerRect = activeScrollContainer.getBoundingClientRect();
      const viewportHeight = activeScrollContainer.clientHeight || containerRect.height;
      if (rowRect.height <= 0 || viewportHeight <= 0) {
        return "missing";
      }

      const nextScrollTop = resolveElementSelectionScrollTop({
        rowElement: selectedRow,
        scrollContainer: activeScrollContainer,
      });

      if (nextScrollTop === null) {
        return "visible";
      }

      if (Math.abs(activeScrollContainer.scrollTop - nextScrollTop) < 0.5) {
        return "visible";
      }

      if (typeof activeScrollContainer.scrollTo === "function") {
        activeScrollContainer.scrollTo({ top: nextScrollTop, behavior: "auto" });
      } else {
        activeScrollContainer.scrollTop = nextScrollTop;
      }

      return "scrolled";
    },
    [resolveActiveScrollContainer],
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
          return;
        }

        if (attempts >= maxAttempts) {
          return;
        }

        attempts += 1;
        selectionScrollFrameRef.current = requestAnimationFrame(runCorrection);
      };

      selectionScrollFrameRef.current = requestAnimationFrame(runCorrection);
    },
    [cancelPendingSelectionScrollCorrection, reconcileRenderedSelectionVisibility],
  );

  const resolveMissingSelectionRenderAlign = useCallback((index: number): "auto" | "start" | "end" => {
    const { visibleStartIndex, visibleStopIndex, overscanStartIndex, overscanStopIndex } = renderedRowRangeRef.current;

    if (visibleStartIndex < 0 || visibleStopIndex < 0) {
      return "auto";
    }

    if (index < overscanStartIndex) {
      return "start";
    }

    if (index > overscanStopIndex) {
      return "end";
    }

    return "auto";
  }, []);

  const requestSelectionRowRender = useCallback(
    (contentId: number, index: number, alignOverride?: "auto" | "start" | "end") => {
      const activeScrollContainer = resolveActiveScrollContainer();

      let align: "auto" | "start" | "end";
      if (alignOverride) {
        align = alignOverride;
      } else {
        const scrollRequest = resolveSelectionScrollRequest({
          index,
          insertionOffsets,
          viewportHeight: activeScrollContainer?.clientHeight ?? height,
          viewportTop: activeScrollContainer?.scrollTop ?? 0,
        });
        align = scrollRequest?.align ?? resolveMissingSelectionRenderAlign(index);
      }

      listRef.current?.scrollToRow({ index, align, behavior: "auto" });

      scheduleSelectionVisibilityCorrection(contentId);
    },
    [
      height,
      insertionOffsets,
      resolveActiveScrollContainer,
      resolveMissingSelectionRenderAlign,
      scheduleSelectionVisibilityCorrection,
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
      cancelPendingSelectionScrollProgressCheck();
    };
  }, [cancelPendingSelectionScrollCorrection, cancelPendingSelectionScrollProgressCheck]);

  // Scroll event listener for progress tracking
  useEffect(() => {
    const activeScrollContainer = resolveActiveScrollContainer();
    if (!activeScrollContainer || selectedContentId === null) {
      cancelPendingSelectionScrollProgressCheck();
      return;
    }

    const handleScroll = () => {
      if (!pendingSelectionScrollRef.current) {
        return;
      }

      if (selectionScrollProgressFrameRef.current !== null) {
        return;
      }

      selectionScrollProgressFrameRef.current = requestAnimationFrame(() => {
        selectionScrollProgressFrameRef.current = null;

        const pendingSelectionScroll = pendingSelectionScrollRef.current;
        if (!pendingSelectionScroll) {
          return;
        }

        const result = reconcileRenderedSelectionVisibility(pendingSelectionScroll.contentId);
        if (result === "visible") {
          pendingSelectionScrollRef.current = null;
          cancelPendingSelectionScrollCorrection();
          return;
        }

        if (result === "missing") {
          requestSelectionRowRender(pendingSelectionScroll.contentId, pendingSelectionScroll.index);
        }
      });
    };

    activeScrollContainer.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      activeScrollContainer.removeEventListener("scroll", handleScroll);
      cancelPendingSelectionScrollProgressCheck();
    };
  }, [
    cancelPendingSelectionScrollCorrection,
    cancelPendingSelectionScrollProgressCheck,
    requestSelectionRowRender,
    reconcileRenderedSelectionVisibility,
    resolveActiveScrollContainer,
    scheduleSelectionVisibilityCorrection,
    selectedContentId,
  ]);

  // Keep the selected row visible without re-scrolling rows that are already fully in view
  useEffect(() => {
    cancelPendingSelectionScrollCorrection();
    cancelPendingSelectionScrollProgressCheck();

    if (selectedContentId === null) {
      pendingSelectionScrollRef.current = null;
      return;
    }

    const selectedIndex = contentIdToSortedIndex.get(selectedContentId) ?? -1;
    if (selectedIndex === -1) {
      pendingSelectionScrollRef.current = null;
      return;
    }

    pendingSelectionScrollRef.current = { contentId: selectedContentId, index: selectedIndex };

    const renderedSelectionVisibility = reconcileRenderedSelectionVisibility(selectedContentId);
    if (renderedSelectionVisibility !== "missing") {
      if (renderedSelectionVisibility === "visible") {
        pendingSelectionScrollRef.current = null;
      }
      return;
    }

    const activeScrollContainer = resolveActiveScrollContainer();
    const scrollRequest = resolveSelectionScrollRequest({
      index: selectedIndex,
      insertionOffsets,
      viewportHeight: activeScrollContainer?.clientHeight ?? height,
      viewportTop: activeScrollContainer?.scrollTop ?? 0,
    });
    const missingSelectionRenderAlign = resolveMissingSelectionRenderAlign(selectedIndex);

    if (!scrollRequest) {
      if (missingSelectionRenderAlign !== "auto") {
        requestSelectionRowRender(selectedContentId, selectedIndex, missingSelectionRenderAlign);
        return;
      }

      scheduleSelectionVisibilityCorrection(selectedContentId);
      return;
    }

    listRef.current?.scrollToRow({ index: selectedIndex, align: scrollRequest.align, behavior: "auto" });

    scheduleSelectionVisibilityCorrection(selectedContentId);
  }, [
    cancelPendingSelectionScrollCorrection,
    cancelPendingSelectionScrollProgressCheck,
    contentIdToSortedIndex,
    height,
    insertionOffsets,
    reconcileRenderedSelectionVisibility,
    resolveActiveScrollContainer,
    resolveMissingSelectionRenderAlign,
    scheduleSelectionVisibilityCorrection,
    selectedContentId,
  ]);

  // Scroll to last added content
  useEffect(() => {
    if (lastAddedContentId === null) return;

    const index = contentIdToSortedIndex.get(lastAddedContentId) ?? -1;
    if (index === -1) return;

    listRef.current?.scrollToRow({ index, align: "start" });

    clearLastAddedContentId();
  }, [lastAddedContentId, contentIdToSortedIndex, clearLastAddedContentId]);

  return { listRef, resolveActiveScrollContainer, handleRowsRendered };
}
