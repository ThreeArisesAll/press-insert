/**
 * ContentList 主组件模块
 *
 * 本模块包含 ContentList 主组件及其所有子模块的导出。
 *
 * 模块结构：
 * - types.ts: 类型定义
 * - constants.ts: 常量定义
 * - contentUtils.ts: 内容渲染工具
 * - TooltipComponents.tsx: Tooltip 组件
 * - ContentItemBody.tsx: 内容项主体组件
 * - BaseContentItem.tsx: 基础内容项组件
 * - VirtualizedContentRow.tsx: 虚拟化行组件
 * - selectionScroll.ts: 选择滚动工具
 * - ContentList.tsx: 主组件（整合所有模块）
 *
 * @module ContentList
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { List, type ListImperativeAPI } from "react-window";
import { useI18n } from "../../i18n";
import { Content } from "../../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../../types/ai";
import {
  useContentStore,
  useContentUiStore,
  useModalStore,
  useAppStore,
  useSelectionStore,
  useContentSortMode,
  useContentSortDirection,
} from "../../store";
import {
  clearContentSelectionInStores,
  extendRangeContentInStores,
  pruneSelectedContentIdsInStores,
  selectRangeContentInStores,
  selectSingleContentInStores,
  setSelectedContentIdInStores,
  toggleCtrlSelectedContentInStores,
  toggleSingleContentInStores,
} from "../../store/selectedContentSync";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../../hooks/useGlobalKeydown";
import { useResolvedElement } from "../../hooks/useResolvedElement";
import { createContent, getContents, updateContentsPositions as updateContentsPositionsApi } from "../../api/tauri";
import { sortContentsForDisplay, computeSingleItemSwap } from "../../utils/contentReorder";
import {
  executeContentInsert,
  executeOrderedContentInsert,
  resolveOrderedSelectionMiddleClickInsert,
} from "../../utils/insertExecution";
import { playSound } from "../../utils/sound";
import {
  resolveDeleteTargetContentIds,
  resolveInsertTargetContentIds,
  resolveMoveTargetContentIds,
} from "../../utils/moveSelection";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";
import {
  getStarToggleActionLabel,
  orderStarToggleTargetContentIds,
  repositionContentsAfterStarToggles,
  resolveStarToggleTargetContentIds,
} from "../../utils/starToggle";

// 子组件
import { VirtualizedContentRow } from "./VirtualizedContentRow";
import { TopContentIndicator, MoreContentIndicator } from "../ScrollEdgeIndicators";

// 类型
import type { ContentListProps, VirtualizedRowProps } from "./types";

// 常量
import { TEXT_ROW_HEIGHT, PAGE_JUMP_SIZE, getContentRowHeight } from "./constants";

// 工具函数
import { resolveElementSelectionScrollTop, resolveSelectionScrollRequest } from "./selectionScroll";

// ============================================================
// 主组件实现
// ============================================================

/**
 * ContentList Component
 * Content list with selection, keyboard navigation, and AI overlay support
 */
export const ContentList: React.FC<ContentListProps> = ({
  contents,
  libraryId,
  aiEngineConfig = DEFAULT_AI_ENGINE_CONFIG,
  height = 600,
  isLoading = false,
  errorMessage = null,
  showContentItemTooltip = false,
}) => {
  const { t } = useI18n();

  // ============================================================
  // Store 状态
  // ============================================================

  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const updateContent = useContentStore((state) => state.updateContent);
  const lastAddedContentId = useContentStore((state) => state.lastAddedContentId);
  const clearLastAddedContentId = useContentStore((state) => state.clearLastAddedContentId);
  const setLastAddedContentId = useContentStore((state) => state.setLastAddedContentId);
  const inputMode = useAppStore((state) => state.inputMode);
  const updateAppContent = useAppStore((state) => state.updateContent);
  const openEditContentModal = useModalStore((state) => state.openEditContentModal);
  const openMoveContentModal = useModalStore((state) => state.openMoveContentModal);
  const openDeleteContentModal = useModalStore((state) => state.openDeleteContentModal);
  const isAnyModalOpen = useModalStore((state) => state.isAnyModalOpen);

  // ============================================================
  // 本地状态
  // ============================================================

  const [updatingStarIds, setUpdatingStarIds] = useState<Set<number>>(new Set());
  const [aiOverlayOpenContentId, setAiOverlayOpenContentId] = useState<number | null>(null);
  const [swapSourceContentIds, setSwapSourceContentIds] = useState<number[]>([]);
  const sharedSwapContentIds = useContentUiStore((state) => state.sharedSwapContentIds);
  const orderedSelectedContentIds = useMemo(
    () => (selectionScope === "content-list" ? selectedContentIds : []),
    [selectedContentIds, selectionScope],
  );

  // ============================================================
  // AI Overlay 可见性处理
  // ============================================================

  const handleAiOverlayVisibilityChange = useCallback((contentId: number, open: boolean) => {
    setAiOverlayOpenContentId((previous) => {
      if (open) {
        return contentId;
      }
      return previous === contentId ? null : previous;
    });
  }, []);

  // ============================================================
  // 稳定的函数引用
  // ============================================================

  const toggleCtrlSelectedContentInStoresRef = useRef(toggleCtrlSelectedContentInStores);
  const toggleSingleContentInStoresRef = useRef(toggleSingleContentInStores);
  const selectRangeContentInStoresRef = useRef(selectRangeContentInStores);
  const extendRangeContentInStoresRef = useRef(extendRangeContentInStores);
  const clearContentSelectionInStoresRef = useRef(clearContentSelectionInStores);
  const inputModeRef = useRef(inputMode);
  useEffect(() => {
    toggleCtrlSelectedContentInStoresRef.current = toggleCtrlSelectedContentInStores;
    toggleSingleContentInStoresRef.current = toggleSingleContentInStores;
    selectRangeContentInStoresRef.current = selectRangeContentInStores;
    extendRangeContentInStoresRef.current = extendRangeContentInStores;
    clearContentSelectionInStoresRef.current = clearContentSelectionInStores;
    inputModeRef.current = inputMode;
  });

  // ============================================================
  // 排序和索引计算
  // ============================================================

  const contentSortMode = useContentSortMode();
  const contentSortDirection = useContentSortDirection();

  const sortedContents = useMemo(
    () => sortContentsForDisplay(contents, contentSortMode, contentSortDirection),
    [contents, contentSortMode, contentSortDirection],
  );
  const sortedContentIds = useMemo(() => sortedContents.map((content) => content.id), [sortedContents]);

  useEffect(() => {
    pruneSelectedContentIdsInStores(
      sortedContents.map((content) => content.id),
      "content-list",
    );
  }, [sortedContents]);

  const rowHeights = useMemo(() => sortedContents.map(getContentRowHeight), [sortedContents]);

  const insertionOffsets = useMemo(() => {
    const offsets = new Array<number>(rowHeights.length + 1);
    offsets[0] = 0;
    for (let index = 0; index < rowHeights.length; index += 1) {
      offsets[index + 1] = offsets[index] + rowHeights[index];
    }
    return offsets;
  }, [rowHeights]);

  const contentIdToSortedIndex = useMemo(() => {
    const map = new Map<number, number>();
    sortedContents.forEach((content, index) => {
      map.set(content.id, index);
    });
    return map;
  }, [sortedContents]);

  // ============================================================
  // 键盘导航
  // ============================================================

  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (sortedContents.length === 0) return;

      if (event.key === "Escape" && swapSourceContentIds.length > 0) {
        event.preventDefault();
        stopGlobalKeydownDispatch(event);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();
        return;
      }

      if (isAnyModalOpen()) return;

      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isEditableTarget) {
        return;
      }

      const currentSelectedContentId = useContentStore.getState().selectedContentId;
      const currentFocusContentId = useAppStore.getState().focusContentId;
      const currentIndex =
        currentSelectedContentId !== null ? (contentIdToSortedIndex.get(currentSelectedContentId) ?? -1) : -1;

      switch (event.key) {
        case "ArrowUp":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null ?
                (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
              : currentIndex;
            if (anchorContentId === null || focusIndex === -1) {
              const lastContent = sortedContents[sortedContents.length - 1];
              selectSingleContentInStores(lastContent.id, "content-list");
              useAppStore.getState().setFocusContentId(lastContent.id);
            } else {
              const prevIndex = (focusIndex - 1 + sortedContents.length) % sortedContents.length;
              const prevContent = sortedContents[prevIndex];
              selectRangeContentInStores(prevContent.id, sortedContentIds, "content-list");
              useAppStore.getState().setFocusContentId(prevContent.id);
            }
          } else if (currentIndex === -1) {
            const lastContent = sortedContents[sortedContents.length - 1];
            selectSingleContentInStores(lastContent.id, "content-list");
            useAppStore.getState().setFocusContentId(lastContent.id);
          } else {
            const prevIndex = (currentIndex - 1 + sortedContents.length) % sortedContents.length;
            const prevContent = sortedContents[prevIndex];
            selectSingleContentInStores(prevContent.id, "content-list");
            useAppStore.getState().setFocusContentId(prevContent.id);
          }
          break;
        case "ArrowDown":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null ?
                (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
              : currentIndex;
            if (anchorContentId === null || focusIndex === -1) {
              const firstContent = sortedContents[0];
              selectSingleContentInStores(firstContent.id, "content-list");
              useAppStore.getState().setFocusContentId(firstContent.id);
            } else {
              const nextIndex = (focusIndex + 1) % sortedContents.length;
              const nextContent = sortedContents[nextIndex];
              selectRangeContentInStores(nextContent.id, sortedContentIds, "content-list");
              useAppStore.getState().setFocusContentId(nextContent.id);
            }
          } else if (currentIndex === -1) {
            const firstContent = sortedContents[0];
            selectSingleContentInStores(firstContent.id, "content-list");
            useAppStore.getState().setFocusContentId(firstContent.id);
          } else {
            const nextIndex = (currentIndex + 1) % sortedContents.length;
            const nextContent = sortedContents[nextIndex];
            selectSingleContentInStores(nextContent.id, "content-list");
            useAppStore.getState().setFocusContentId(nextContent.id);
          }
          break;
        case "Home":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            if (anchorContentId !== null) {
              selectRangeContentInStores(sortedContents[0].id, sortedContentIds, "content-list");
              useAppStore.getState().setFocusContentId(sortedContents[0].id);
            } else {
              selectSingleContentInStores(sortedContents[0].id, "content-list");
              useAppStore.getState().setFocusContentId(sortedContents[0].id);
            }
          } else {
            selectSingleContentInStores(sortedContents[0].id, "content-list");
            useAppStore.getState().setFocusContentId(sortedContents[0].id);
          }
          break;
        case "End":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            if (anchorContentId !== null) {
              selectRangeContentInStores(
                sortedContents[sortedContents.length - 1].id,
                sortedContentIds,
                "content-list",
              );
              useAppStore.getState().setFocusContentId(sortedContents[sortedContents.length - 1].id);
            } else {
              selectSingleContentInStores(sortedContents[sortedContents.length - 1].id, "content-list");
              useAppStore.getState().setFocusContentId(sortedContents[sortedContents.length - 1].id);
            }
          } else {
            selectSingleContentInStores(sortedContents[sortedContents.length - 1].id, "content-list");
            useAppStore.getState().setFocusContentId(sortedContents[sortedContents.length - 1].id);
          }
          break;
        case "PageUp": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null ?
                (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
              : currentIndex;
            if (anchorContentId !== null && focusIndex !== -1) {
              const nextIndex = Math.max(0, focusIndex - PAGE_JUMP_SIZE);
              selectRangeContentInStores(sortedContents[nextIndex].id, sortedContentIds, "content-list");
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            } else {
              const nextIndex = currentIndex === -1 ? 0 : Math.max(0, currentIndex - PAGE_JUMP_SIZE);
              selectSingleContentInStores(sortedContents[nextIndex].id, "content-list");
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            }
          } else {
            const nextIndex = currentIndex === -1 ? 0 : Math.max(0, currentIndex - PAGE_JUMP_SIZE);
            selectSingleContentInStores(sortedContents[nextIndex].id, "content-list");
            useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
          }
          break;
        }
        case "PageDown": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null ?
                (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
              : currentIndex;
            if (anchorContentId !== null && focusIndex !== -1) {
              const nextIndex = Math.min(sortedContents.length - 1, focusIndex + PAGE_JUMP_SIZE);
              selectRangeContentInStores(sortedContents[nextIndex].id, sortedContentIds, "content-list");
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            } else {
              const nextIndex =
                currentIndex === -1 ?
                  Math.min(sortedContents.length - 1, PAGE_JUMP_SIZE - 1)
                : Math.min(sortedContents.length - 1, currentIndex + PAGE_JUMP_SIZE);
              selectSingleContentInStores(sortedContents[nextIndex].id, "content-list");
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            }
          } else {
            const nextIndex =
              currentIndex === -1 ?
                Math.min(sortedContents.length - 1, PAGE_JUMP_SIZE - 1)
              : Math.min(sortedContents.length - 1, currentIndex + PAGE_JUMP_SIZE);
            selectSingleContentInStores(sortedContents[nextIndex].id, "content-list");
            useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
          }
          break;
        }
        case "Delete":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (currentSelectedContentId !== null) {
            const { selectedContentIds: latestSelectedContentIds, selectionScope: latestSelectionScope } =
              useSelectionStore.getState();
            openDeleteContentModal(
              currentSelectedContentId,
              resolveDeleteTargetContentIds(
                currentSelectedContentId,
                latestSelectionScope === "content-list" ? latestSelectedContentIds : [],
              ),
            );
          }
          break;
      }
    },
    [
      sortedContents,
      sortedContentIds,
      isAnyModalOpen,
      contentIdToSortedIndex,
      openDeleteContentModal,
      swapSourceContentIds,
    ],
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 20 });

  // ============================================================
  // 滚动容器引用
  // ============================================================

  const listRef = useRef<ListImperativeAPI | null>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollContainer = useResolvedElement(
    useCallback(() => {
      const element = listRef.current?.element ?? null;
      return element?.isConnected ? element : null;
    }, []),
    [libraryId, sortedContents.length],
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
        // Use "auto" behavior because the correction is always system-driven
        // (triggered by handleRowsRendered, scheduleSelectionVisibilityCorrection,
        // or the main selected-content effect). Smooth animation combined with a
        // prior instant scrollToRow creates a visible two-phase scroll jump.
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

        // Guard: if handleRowsRendered already resolved this pending scroll
        // or the selection has changed, don't waste a reconciliation call.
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
        // Caller already resolved the alignment (avoids redundant computation).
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

  useEffect(() => {
    return () => {
      clearLastAddedContentId();
    };
  }, [libraryId, clearLastAddedContentId]);

  useEffect(() => {
    return () => {
      cancelPendingSelectionScrollCorrection();
      cancelPendingSelectionScrollProgressCheck();
    };
  }, [cancelPendingSelectionScrollCorrection, cancelPendingSelectionScrollProgressCheck]);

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

  // Keep the selected row visible without re-scrolling rows that are already fully in view.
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
        // scrollRequest is null → resolveSelectionScrollRequest would return null
        // → requestSelectionRowRender would fall back to resolveMissingSelectionRenderAlign.
        // Pass the pre-computed value to skip the redundant computation.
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

  useEffect(() => {
    if (lastAddedContentId === null) return;

    const index = contentIdToSortedIndex.get(lastAddedContentId) ?? -1;
    if (index === -1) return;

    listRef.current?.scrollToRow({ index, align: "start" });

    clearLastAddedContentId();
  }, [lastAddedContentId, contentIdToSortedIndex, clearLastAddedContentId]);

  // ============================================================
  // 选择处理
  // ============================================================

  const handleSelect = useCallback((contentId: number, event: React.MouseEvent<HTMLDivElement>) => {
    const rowElement = event.currentTarget;
    if (rowElement.getAttribute("data-suppress-next-row-click") === "true") {
      rowElement.removeAttribute("data-suppress-next-row-click");
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    let nextSelectedContentIds: number[];
    const isCtrl = event.ctrlKey || event.metaKey;
    const isShift = event.shiftKey;

    if (isShift && isCtrl) {
      nextSelectedContentIds = extendRangeContentInStoresRef.current(
        contentId,
        sortedContentIdsRef.current,
        "content-list",
      );
    } else if (isShift) {
      nextSelectedContentIds = selectRangeContentInStoresRef.current(
        contentId,
        sortedContentIdsRef.current,
        "content-list",
      );
    } else if (isCtrl) {
      nextSelectedContentIds = toggleCtrlSelectedContentInStoresRef.current(contentId, "content-list");
    } else {
      nextSelectedContentIds = toggleSingleContentInStoresRef.current(contentId, "content-list");
    }

    const nextSelectedContentId = nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null;
    useAppStore.getState().setFocusContentId(contentId);
    if (nextSelectedContentId === null) {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
  }, []);

  // Click blank area: clear selected content and focus
  const handleListBackgroundMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (!e.currentTarget.contains(target)) return;
    if (target.closest("[data-content-id]")) return;
    if (target.closest('[data-content-context-menu="true"]')) return;

    clearContentSelectionInStoresRef.current();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, []);

  // ============================================================
  // O(1) content lookup for action handlers
  // ============================================================

  const contentById = useMemo(() => {
    const map = new Map<number, Content>();
    for (const content of contents) {
      map.set(content.id, content);
    }
    return map;
  }, [contents]);
  const contentByIdRef = useRef(contentById);
  const orderedSelectedContentIdsRef = useRef(orderedSelectedContentIds);
  const sortedContentIdsRef = useRef(sortedContentIds);
  useEffect(() => {
    contentByIdRef.current = contentById;
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    sortedContentIdsRef.current = sortedContentIds;
  }, [contentById, orderedSelectedContentIds, sortedContentIds]);

  // ============================================================
  // Star 切换处理
  // ============================================================

  const resolveStarActionLabel = useCallback(
    (contentIds: number[]) => {
      const targetContents = contentIds
        .map((id) => contentById.get(id))
        .filter((content): content is Content => Boolean(content));

      return getStarToggleActionLabel(targetContents, t);
    },
    [contentById, t],
  );

  const handleToggleStar = useCallback(async (contentId: number, e: React.MouseEvent, contentIds?: number[]) => {
    e.stopPropagation();

    const targetContentIds = orderStarToggleTargetContentIds(
      contentIds?.length ?
        [...contentIds]
      : resolveStarToggleTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
      sortedContentIdsRef.current,
    );

    let shouldProceed = false;
    setUpdatingStarIds((previous) => {
      if (targetContentIds.some((id) => previous.has(id))) {
        return previous;
      }
      const next = new Set(previous);
      targetContentIds.forEach((id) => next.add(id));
      shouldProceed = true;
      return next;
    });

    if (!shouldProceed) {
      return;
    }

    const appState = useAppStore.getState();
    const currentContents = appState.contents;
    const currentContentById = new Map(currentContents.map((content) => [content.id, content]));
    const targetContents = targetContentIds
      .map((id) => currentContentById.get(id))
      .filter((content): content is Content => Boolean(content));

    if (targetContents.length === 0) {
      setUpdatingStarIds((previous) => {
        const next = new Set(previous);
        targetContentIds.forEach((id) => next.delete(id));
        return next;
      });
      return;
    }

    const refreshAffectedLibraries = async (libraryIds: number[]) => {
      if (libraryIds.length === 0) {
        return false;
      }

      try {
        let refreshedAppContents = useAppStore.getState().contents;
        for (const affectedLibraryId of libraryIds) {
          const refreshedContents = await getContents(affectedLibraryId);
          refreshedAppContents = mergeRefreshedLibrariesContents(refreshedAppContents, refreshedContents);
        }
        useAppStore.getState().setContents(refreshedAppContents);
        return true;
      } catch (refreshError) {
        console.error("Failed to recover libraries after star reorder failure:", refreshError);
        return false;
      }
    };

    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const updatedContents: Content[] = [];

      for (const targetContent of targetContents) {
        const updated = await invoke<Content>("update_content_starred", {
          input: { id: targetContent.id, is_starred: !targetContent.is_starred },
        });
        updatedContents.push(updated);
      }

      const nextContents = repositionContentsAfterStarToggles(
        currentContents,
        updatedContents,
        targetContents.map((content) => content.id),
      );
      const affectedLibraryIds = [...new Set(updatedContents.map((content) => content.library_id))];
      const changedPositionsByLibrary = new Map<number, Array<{ id: number; position: number }>>();

      for (const affectedLibraryId of affectedLibraryIds) {
        const currentLibraryContents = currentContents.filter((item) => item.library_id === affectedLibraryId);
        const currentPositionById = new Map(currentLibraryContents.map((item) => [item.id, item.position]));
        const nextLibraryContents = nextContents.filter((item) => item.library_id === affectedLibraryId);
        const changedPositions = nextLibraryContents
          .filter((item) => currentPositionById.get(item.id) !== item.position)
          .map((item) => ({ id: item.id, position: item.position }));

        if (changedPositions.length > 0) {
          changedPositionsByLibrary.set(affectedLibraryId, changedPositions);
        }
      }

      appState.setContents(nextContents);
      playSound("/sounds/success-3.mp3");

      if (changedPositionsByLibrary.size > 0) {
        try {
          await Promise.all(
            [...changedPositionsByLibrary.entries()].map(([affectedLibraryId, changedPositions]) =>
              updateContentsPositionsApi(affectedLibraryId, changedPositions),
            ),
          );
        } catch (positionError) {
          console.error("Failed to persist star reorder:", positionError);
          const recovered = await refreshAffectedLibraries(affectedLibraryIds);
          if (!recovered) {
            appState.setContents(currentContents);
          }
        }
      }
    } catch (error) {
      const successfulLibraryIds = [...new Set(targetContents.map((content) => content.library_id))];
      const recovered = await refreshAffectedLibraries(successfulLibraryIds);
      if (!recovered) {
        appState.setContents(currentContents);
      }
      console.error("Failed to toggle star:", error);
    } finally {
      setUpdatingStarIds((previous) => {
        const next = new Set(previous);
        targetContentIds.forEach((id) => next.delete(id));
        return next;
      });
    }
  }, []);

  // ============================================================
  // 编辑/删除/移动处理
  // ============================================================

  const handleEdit = useCallback(
    (contentId: number) => {
      openEditContentModal(contentId);
    },
    [openEditContentModal],
  );

  const handleInsert = useCallback(async (contentId: number, contentIds?: number[]) => {
    const targetContentIds =
      contentIds ?? resolveInsertTargetContentIds(contentId, orderedSelectedContentIdsRef.current);
    const orderedContents = targetContentIds.map((id) => contentByIdRef.current.get(id) ?? null);

    try {
      const result = await executeOrderedContentInsert(orderedContents);
      if (result?.success) {
        playSound("/sounds/success-2.mp3");
      }
    } catch (error) {
      console.error("[ContentList] Context menu insert failed:", error);
    }
  }, []);

  const handleDelete = useCallback(
    (contentId: number, contentIds?: number[]) => {
      openDeleteContentModal(
        contentId,
        contentIds ?? resolveDeleteTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
      );
    },
    [openDeleteContentModal],
  );

  const handleMove = useCallback(
    (contentId: number, contentIds?: number[]) => {
      openMoveContentModal(
        contentId,
        contentIds ?? resolveMoveTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
      );
    },
    [openMoveContentModal],
  );

  const handleContextMenuOpen = useCallback((contentId: number) => {
    if (orderedSelectedContentIdsRef.current.includes(contentId)) {
      return [...orderedSelectedContentIdsRef.current];
    }

    const nextSelectedContentIds = selectSingleContentInStores(contentId, "content-list");
    orderedSelectedContentIdsRef.current = nextSelectedContentIds;
    return [...nextSelectedContentIds];
  }, []);

  // ============================================================
  // AI 结果应用处理
  // ============================================================

  const handleApplyAiResult = useCallback(
    async (contentId: number, nextValue: string) => {
      const target = contentById.get(contentId);
      if (!target) {
        throw new Error(t("searchResults.contentNotFound"));
      }

      const nextTextValue = target.content_type === "text" ? nextValue : target.text_value;
      const nextNoteText =
        target.content_type === "text" ? (target.note_text ?? null)
        : nextValue.trim() ? nextValue
        : null;

      const { invoke } = await import("@tauri-apps/api/core");
      const updated = await invoke<Content>("update_content", {
        input: {
          id: contentId,
          text_value: nextTextValue,
          image_path: target.image_path ?? null,
          video_path: target.video_path ?? null,
          audio_path: target.audio_path ?? null,
          note_text: nextNoteText,
        },
      });

      const updates = { text_value: updated.text_value, note_text: updated.note_text, updated_at: updated.updated_at };

      updateContent(contentId, updates);
      updateAppContent(contentId, updates);
    },
    [contentById, updateContent, updateAppContent],
  );

  // ============================================================
  // 保存为新内容处理
  // ============================================================

  const handleSaveAsNewContent = useCallback(
    async (text: string, targetLibraryId: number) => {
      const newContent = await createContent(
        targetLibraryId,
        "text",
        text,
        null, // imagePath
        null, // noteText
        null, // videoPath
        null, // audioPath
      );

      try {
        const refreshedContents = await getContents(targetLibraryId);
        const contentStoreState = useContentStore.getState();
        const appStoreState = useAppStore.getState();

        contentStoreState.setContents(mergeRefreshedLibrariesContents(contentStoreState.contents, refreshedContents));
        appStoreState.setContents(mergeRefreshedLibrariesContents(appStoreState.contents, refreshedContents));
      } catch (refreshError) {
        console.error("Failed to refresh library after save as new content:", refreshError);
        const contentStoreState = useContentStore.getState();
        const appStoreState = useAppStore.getState();

        contentStoreState.setContents(insertContentWithPositionShift(contentStoreState.contents, newContent));
        appStoreState.setContents(insertContentWithPositionShift(appStoreState.contents, newContent));
      }
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
    },
    [setLastAddedContentId],
  );

  // ============================================================
  // 中键点击插入处理
  // ============================================================

  const handleMiddleClickInsert = useCallback(async (contentId: number, e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 1 || inputModeRef.current !== "normal") {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    try {
      const content = contentByIdRef.current.get(contentId);
      const { shouldInsertOrderedSelection, orderedContents } = resolveOrderedSelectionMiddleClickInsert(
        contentId,
        orderedSelectedContentIdsRef.current,
        (selectedId) => contentByIdRef.current.get(selectedId) ?? null,
      );

      if (shouldInsertOrderedSelection) {
        const result = await executeOrderedContentInsert(orderedContents);
        if (result?.success) {
          playSound("/sounds/success-2.mp3");
        }
        return;
      }

      const result = await executeContentInsert(contentId, { content });
      if (result?.success) {
        playSound("/sounds/success-2.mp3");
      }
    } catch (error) {
      console.error("[ContentList] Middle click insert failed:", error);
    }
  }, []);

  // ============================================================
  // 交换位置处理
  // ============================================================

  const handleSwapActivate = useCallback(
    (contentId: number) => {
      const currentSwapIds = swapSourceContentIds;
      let newIds: number[];
      // If clicked card is in the current multi-selection, treat entire selection as source group
      if (orderedSelectedContentIds.length > 1 && orderedSelectedContentIds.includes(contentId)) {
        newIds =
          (
            currentSwapIds.length === orderedSelectedContentIds.length &&
            orderedSelectedContentIds.every((id) => currentSwapIds.includes(id))
          ) ?
            []
          : [...orderedSelectedContentIds];
      } else {
        newIds = currentSwapIds.includes(contentId) && currentSwapIds.length === 1 ? [] : [contentId];
      }
      setSwapSourceContentIds(newIds);
      // Sync to shared store for LibraryList cross-library move
      if (newIds.length > 0) {
        useContentUiStore.getState().setSharedSwapContentIds(newIds, libraryId);
      } else {
        useContentUiStore.getState().clearSharedSwapContentIds();
      }
    },
    [orderedSelectedContentIds, swapSourceContentIds, libraryId],
  );

  const handleSwapExecute = useCallback(
    async (targetContentId: number) => {
      const sourceIds = swapSourceContentIds;
      if (sourceIds.length === 0) return;

      const targetContent = contents.find((c) => c.id === targetContentId);
      if (!targetContent) return;
      // Can't swap/move onto a target that's in the source group
      if (sourceIds.includes(targetContentId)) return;

      if (sourceIds.length === 1) {
        // Single item swap: exchange positions
        // Use the full contents from the store so other libraries' contents are preserved
        const appState = useAppStore.getState();
        const fullContents = appState.contents;
        const swapResult = computeSingleItemSwap(sourceIds[0], targetContentId, fullContents);
        if (!swapResult) return;

        appState.setContents(swapResult.updated);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();

        try {
          await updateContentsPositionsApi(libraryId, swapResult.positions);
          playSound("/sounds/success-3.mp3");
        } catch (error) {
          console.error("Failed to persist content swap:", error);
          appState.setContents(fullContents);
        }
        return;
      }

      // Multi-item group move: place all source items after the target
      // Use the full contents from the store so other libraries' contents are preserved
      const appState = useAppStore.getState();
      const fullContents = appState.contents;
      const scopedContents = fullContents.filter((c) => c.library_id === libraryId);

      const sourceContents = sourceIds
        .map((id) => scopedContents.find((c) => c.id === id))
        .filter((c): c is typeof c => c != null)
        .sort((a, b) => a.position - b.position);

      if (sourceContents.length === 0) return;

      // Assign new positions: target stays, source items go after target, rest shift
      const nonSourceIds = new Set(sourceIds);
      const nonSourceItems = scopedContents
        .filter((c) => !nonSourceIds.has(c.id))
        .sort((a, b) => a.position - b.position);

      const rebuild: { id: number; position: number }[] = [];
      let pos = 0;
      for (const item of nonSourceItems) {
        rebuild.push({ id: item.id, position: pos++ });
        // After placing the target, insert all source items
        if (item.id === targetContentId) {
          for (const src of sourceContents) {
            rebuild.push({ id: src.id, position: pos++ });
          }
        }
      }

      const positionMap = new Map(rebuild.map((r) => [r.id, r.position]));
      const updatedScopedContents = scopedContents.map((c) => {
        const nextPos = positionMap.get(c.id);
        return nextPos != null ? { ...c, position: nextPos } : c;
      });

      const otherContents = fullContents.filter((c) => c.library_id !== libraryId);
      appState.setContents([...otherContents, ...updatedScopedContents]);
      setSwapSourceContentIds([]);
      useContentUiStore.getState().clearSharedSwapContentIds();

      try {
        const changes = rebuild.filter((r) => {
          const original = scopedContents.find((c) => c.id === r.id);
          return original && original.position !== r.position;
        });
        await updateContentsPositionsApi(libraryId, changes);
        playSound("/sounds/success-3.mp3");
      } catch (error) {
        console.error("Failed to persist group move:", error);
        appState.setContents(fullContents);
      }
    },
    [swapSourceContentIds, contents, libraryId, updateContentsPositionsApi],
  );

  const registerExternalDialog = useModalStore((state) => state.registerExternalDialog);
  const unregisterExternalDialog = useModalStore((state) => state.unregisterExternalDialog);

  useEffect(() => {
    if (swapSourceContentIds.length > 0) {
      registerExternalDialog();
      return () => unregisterExternalDialog();
    }
  }, [swapSourceContentIds, registerExternalDialog, unregisterExternalDialog]);

  // Clear swap state when sort mode changes — if the user switches sort mode
  // while in swap mode, the visual order changes, making swap positions invalid.
  useEffect(() => {
    if (swapSourceContentIds.length > 0) {
      setSwapSourceContentIds([]);
    }
  }, [contentSortMode]);

  // Sync from shared store back to local state when swap mode is ended externally
  // (e.g., via cross-library move in LibraryList). Without this, ContentList
  // would remain in swap mode with stale local swapSourceContentIds, preventing
  // normal content selection.
  const swapSourceContentIdsRef = useRef(swapSourceContentIds);
  swapSourceContentIdsRef.current = swapSourceContentIds;
  useEffect(() => {
    if (sharedSwapContentIds.length === 0 && swapSourceContentIdsRef.current.length > 0) {
      setSwapSourceContentIds([]);
    }
  }, [sharedSwapContentIds]);

  // Activate swap position mode in response to the global Cmd/Ctrl + S shortcut.
  // The shortcut handler in useGlobalAppShortcuts dispatches a custom event with
  // the current view scope; this list reacts only when scope matches.
  const handleSwapActivateRef = useRef(handleSwapActivate);
  const orderedSelectedContentIdsForShortcutRef = useRef(orderedSelectedContentIds);
  handleSwapActivateRef.current = handleSwapActivate;
  orderedSelectedContentIdsForShortcutRef.current = orderedSelectedContentIds;
  useEffect(() => {
    const handleActivateSwapShortcut = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string }>).detail;
      if (detail?.source !== "content-list") {
        return;
      }
      const currentSelectedIds = orderedSelectedContentIdsForShortcutRef.current;
      if (currentSelectedIds.length === 0) {
        return;
      }
      handleSwapActivateRef.current(currentSelectedIds[0]);
    };

    window.addEventListener("content-list:activate-swap", handleActivateSwapShortcut);
    return () => {
      window.removeEventListener("content-list:activate-swap", handleActivateSwapShortcut);
    };
  }, []);

  // ============================================================
  // 渲染配置
  // ============================================================

  const hasItems = sortedContents.length > 0;

  const getRowHeight = useCallback(
    (index: number): number => {
      return rowHeights[index] ?? TEXT_ROW_HEIGHT;
    },
    [rowHeights],
  );

  const rowProps = useMemo<VirtualizedRowProps>(
    () => ({
      sortedContents,
      libraryId,
      aiOverlayOpenContentId,
      selectedContentId,
      selectedContentIds: orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      onSelect: handleSelect,
      onMiddleClickInsert: handleMiddleClickInsert,
      onToggleStar: handleToggleStar,
      onEdit: handleEdit,
      onInsert: handleInsert,
      onMove: handleMove,
      onDelete: handleDelete,
      onApplyAiResult: handleApplyAiResult,
      onAiOverlayVisibilityChange: handleAiOverlayVisibilityChange,
      onContextMenuOpen: handleContextMenuOpen,
      onSaveAsNewContent: handleSaveAsNewContent,
      updatingStarIds,
      contentSortMode,
      swapSourceContentIds,
      isSwapSourceStarred:
        swapSourceContentIds.length === 1 ?
          (contents.find((c) => c.id === swapSourceContentIds[0])?.is_starred ?? null)
        : null,
      onSwapActivate: handleSwapActivate,
      onSwapExecute: handleSwapExecute,
    }),
    [
      sortedContents,
      libraryId,
      aiOverlayOpenContentId,
      selectedContentId,
      orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      handleSelect,
      handleMiddleClickInsert,
      handleToggleStar,
      handleEdit,
      handleInsert,
      handleMove,
      handleDelete,
      handleApplyAiResult,
      handleAiOverlayVisibilityChange,
      handleContextMenuOpen,
      handleSaveAsNewContent,
      updatingStarIds,
      contentSortMode,
      swapSourceContentIds,
      handleSwapActivate,
      handleSwapExecute,
      contents,
    ],
  );

  // ============================================================
  // 渲染
  // ============================================================

  const renderContentList = () => {
    if (!hasItems) {
      return (
        <div
          className="relative w-full"
          style={{ height: height }}
          onMouseDownCapture={handleListBackgroundMouseDown}
          data-testid="content-list-container"
        >
          <div
            ref={scrollContainerRef}
            data-content-scroll
            className="w-full overflow-y-auto scrollbar-hide flex flex-col gap-0.5"
            style={{ height: height }}
          >
            {isLoading && (
              <div className="flex items-center justify-center py-8 text-foreground-variant">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-secondary mr-3"></div>
                <span>{t("contentList.moving")}</span>
              </div>
            )}
            {errorMessage && (
              <div className="bg-destructive/90 border border-destructive text-foreground px-4 py-2 rounded-lg mb-4">
                {t("contentList.failedToMove", { message: errorMessage })}
              </div>
            )}
          </div>
          <MoreContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={true} />
        </div>
      );
    }

    return (
      <div
        ref={listContainerRef}
        className="relative w-full"
        style={{ height: height }}
        onMouseDownCapture={handleListBackgroundMouseDown}
        data-testid="content-list-container"
      >
        <List
          key={`library-list-${libraryId}`}
          listRef={listRef}
          defaultHeight={height}
          rowCount={sortedContents.length}
          rowHeight={getRowHeight}
          rowComponent={VirtualizedContentRow}
          rowProps={rowProps}
          overscanCount={2}
          onRowsRendered={handleRowsRendered}
          className="scrollbar-hide"
        />

        <TopContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={false} />

        {(isLoading || errorMessage) && (
          <div className="absolute top-2 left-2 right-2 z-10 flex flex-col gap-2 pointer-events-none">
            {isLoading && (
              <div className="flex items-center justify-center py-2 px-3 rounded-lg bg-background/90 text-foreground-variant">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-secondary mr-3"></div>
                <span>{t("contentList.moving")}</span>
              </div>
            )}
            {errorMessage && (
              <div className="bg-destructive/90 border border-destructive text-foreground px-4 py-2 rounded-lg">
                {t("contentList.failedToMove", { message: errorMessage })}
              </div>
            )}
          </div>
        )}

        <MoreContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={false} />
      </div>
    );
  };

  return <>{renderContentList()}</>;
};

// ============================================================
// 导出
// ============================================================

export { BaseContentItem } from "./BaseContentItem";
