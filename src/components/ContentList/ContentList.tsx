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
 * - useSelectionScrollSync.ts: 选择滚动同步 hook
 * - useContentListRefs.ts: 内容列表 ref 同步 hook
 * - ContentList.tsx: 主组件（整合所有模块）
 *
 * @module ContentList
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { List } from "react-window";
import { useI18n } from "../../i18n";
import { Content, ContentId, LibraryId, asContentId, asLibraryId } from "../../types";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DEFAULT_AI_ENGINE_CONFIG } from "../../types/ai";
import {
  useContentDataStore,
  useContentUiStore,
  useModalStore,
  useInputModeStore,
  useSelectionStore,
  useContentSortMode,
  useContentSortDirection,
} from "../../store";
import { selectSingleContentInStores, setSelectedContentIdInStores } from "../../store/selectedContentSync";
import { useContentListActions } from "../../hooks/useContentListActions";
import { createContent, getContents, updateContentsPositions as updateContentsPositionsApi } from "../../api";
import { sortContentsForDisplay } from "../../utils/contentReorder";
import { executeOrderedContentInsert } from "../../utils/insertExecution";
import { playSound } from "../../utils/sound";
import {
  resolveDeleteTargetContentIds,
  resolveInsertTargetContentIds,
  resolveMoveTargetContentIds,
} from "../../utils/moveSelection";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";

// 子组件
import { VirtualizedContentRow } from "./VirtualizedContentRow";
import { TopContentIndicator, MoreContentIndicator } from "../ScrollEdgeIndicators";

// 类型
import type { ContentListProps, VirtualizedRowProps } from "./types";

// 常量
import { TEXT_ROW_HEIGHT, PAGE_JUMP_SIZE, getContentRowHeight } from "./constants";

// 工具函数
import { planSelectionAction, type NavigationDirection } from "./keyboardNavigation";

// Hooks
import { useSelectionScrollSync } from "./useSelectionScrollSync";
import { useContentListRefs } from "./useContentListRefs";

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

  const selectedContentId = useContentDataStore((state) => state.selectedContentId);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const updateContent = useContentDataStore((state) => state.updateContent);
  const lastAddedContentId = useContentUiStore((state) => state.lastAddedContentId);
  const clearLastAddedContentId = useContentUiStore((state) => state.clearLastAddedContentId);
  const setLastAddedContentId = useContentUiStore((state) => state.setLastAddedContentId);
  const inputMode = useInputModeStore((state) => state.inputMode);
  const updateAppContent = useContentDataStore((state) => state.updateContent);
  const openModal = useModalStore((state) => state.openModal);
  const openEditContentModal = useCallback(
    (contentId: ContentId) => openModal("editContent", { contentId }),
    [openModal],
  );
  const openMoveContentModal = useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => openModal("moveContent", { contentId, contentIds }),
    [openModal],
  );
  const openDeleteContentModal = useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => openModal("deleteContent", { contentId, contentIds }),
    [openModal],
  );

  // ============================================================
  // 本地状态
  // ============================================================

  const [aiOverlayOpenContentId, setAiOverlayOpenContentId] = useState<ContentId | null>(null);
  const orderedSelectedContentIds = useMemo(
    () => (selectionScope === "content-list" ? selectedContentIds : []),
    [selectedContentIds, selectionScope],
  );

  // ============================================================
  // AI Overlay 可见性处理
  // ============================================================

  const handleAiOverlayVisibilityChange = useCallback((contentId: ContentId, open: boolean) => {
    setAiOverlayOpenContentId((previous) => {
      if (open) {
        return contentId;
      }
      return previous === contentId ? null : previous;
    });
  }, []);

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
    const map = new Map<ContentId, number>();
    sortedContents.forEach((content, index) => {
      map.set(content.id, index);
    });
    return map;
  }, [sortedContents]);

  // ============================================================
  // O(1) content lookup for action handlers
  // ============================================================

  const contentById = useMemo(() => {
    const map = new Map<ContentId, Content>();
    for (const content of contents) {
      map.set(content.id, content);
    }
    return map;
  }, [contents]);

  // ============================================================
  // Latest-value refs (avoid stale closures in callbacks)
  // ============================================================

  const {
    toggleCtrlSelectedContentInStoresRef,
    toggleSingleContentInStoresRef,
    selectRangeContentInStoresRef,
    extendRangeContentInStoresRef,
    inputModeRef,
    contentByIdRef,
    orderedSelectedContentIdsRef,
    sortedContentIdsRef,
  } = useContentListRefs({ contentById, orderedSelectedContentIds, sortedContentIds, inputMode });

  // ============================================================
  // 键盘导航
  // ============================================================

  const moveSelection = useCallback(
    (direction: NavigationDirection, shift: boolean) => {
      const plan = planSelectionAction({
        direction,
        shift,
        currentSelectedContentId: useContentDataStore.getState().selectedContentId,
        currentFocusContentId: useContentDataStore.getState().focusContentId,
        contentIdToSortedIndex,
        sortedContents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      if (!plan) return;

      if (plan.mode === "range") {
        selectRangeContentInStoresRef.current(plan.targetId, sortedContentIds, "content-list");
      } else {
        toggleSingleContentInStoresRef.current(plan.targetId, "content-list");
      }
      useContentDataStore.getState().setFocusContentId(plan.targetId);
    },
    [
      contentIdToSortedIndex,
      sortedContents,
      sortedContentIds,
      selectRangeContentInStoresRef,
      toggleSingleContentInStoresRef,
    ],
  );

  // ============================================================
  // Selection scroll sync
  // ============================================================

  const { listRef, resolveActiveScrollContainer, handleRowsRendered } = useSelectionScrollSync({
    libraryId,
    sortedContentsLength: sortedContents.length,
    contentIdToSortedIndex,
    insertionOffsets,
    height,
    selectedContentId,
    lastAddedContentId,
    clearLastAddedContentId,
  });

  // Clear last added content ID when library changes
  useEffect(() => {
    return () => {
      clearLastAddedContentId();
    };
  }, [libraryId, clearLastAddedContentId]);

  // ============================================================
  // 选择处理
  // ============================================================

  const handleSelect = useCallback(
    (contentId: ContentId, event: React.MouseEvent<HTMLDivElement>) => {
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
      useContentDataStore.getState().setFocusContentId(contentId);
      if (nextSelectedContentId === null) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
    },
    [
      extendRangeContentInStoresRef,
      selectRangeContentInStoresRef,
      toggleCtrlSelectedContentInStoresRef,
      toggleSingleContentInStoresRef,
      sortedContentIdsRef,
    ],
  );

  // ============================================================
  // Shared content list actions via hook
  // ============================================================

  const {
    handleToggleStar,
    resolveStarActionLabel,
    swapSourceContentIds,
    updatingStarIds,
    handleSwapActivate,
    handleSwapExecute,
    handleListBackgroundMouseDown,
    handleMiddleClickInsert,
    pruneSelectedContentIds,
  } = useContentListActions({
    scope: "content-list",
    contents: sortedContents,
    contentById,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    contentByIdRef,
    orderedVisibleContentIdsRef: sortedContentIdsRef,
    inputMode,
    inputModeRef,
    libraryId,
    resolveSwapSourceLibraryId: useCallback(
      (_newIds: ContentId[], _contentById: Map<ContentId, Content>) => libraryId,
      [libraryId],
    ),
    persistPositions: useCallback(
      (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) =>
        updateContentsPositionsApi(libraryId, positions),
      [],
    ),
    persistPositionsByLibrary: useCallback(async (changes: Map<LibraryId, Array<{ id: ContentId; position: number }>>) => {
      await Promise.all(
        [...changes.entries()].map(([affectedLibraryId, changedPositions]) =>
          updateContentsPositionsApi(affectedLibraryId, changedPositions),
        ),
      );
    }, []),
    navigateSelection: moveSelection,
    blurOnBackgroundClick: true,
  });

  // Prune selected content IDs when sorted contents change
  useEffect(() => {
    pruneSelectedContentIds();
  }, [sortedContents, pruneSelectedContentIds]);

  // ============================================================
  // 编辑/删除/移动处理
  // ============================================================

  const handleEdit = useCallback(
    (contentId: ContentId) => {
      openEditContentModal(contentId);
    },
    [openEditContentModal],
  );

  const handleInsert = useCallback(
    async (contentId: ContentId, contentIds?: ContentId[]) => {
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
    },
    [contentByIdRef, orderedSelectedContentIdsRef],
  );

  const handleDelete = useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => {
      openDeleteContentModal(
        contentId,
        contentIds ?? resolveDeleteTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
      );
    },
    [openDeleteContentModal, orderedSelectedContentIdsRef],
  );

  const handleMove = useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => {
      openMoveContentModal(
        contentId,
        contentIds ?? resolveMoveTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
      );
    },
    [openMoveContentModal, orderedSelectedContentIdsRef],
  );

  const handleContextMenuOpen = useCallback(
    (contentId: ContentId) => {
      if (orderedSelectedContentIdsRef.current.includes(contentId)) {
        return [...orderedSelectedContentIdsRef.current];
      }

      const nextSelectedContentIds = selectSingleContentInStores(contentId, "content-list");
      orderedSelectedContentIdsRef.current = nextSelectedContentIds;
      return [...nextSelectedContentIds];
    },
    [orderedSelectedContentIdsRef],
  );

  // ============================================================
  // AI 结果应用处理
  // ============================================================

  const handleApplyAiResult = useCallback(
    async (contentId: ContentId, nextValue: string) => {
      const target = contentById.get(contentId);
      if (!target) {
        throw new Error(t("searchResults.contentNotFound"));
      }

      const nextTextValue = target.content_type === CONTENT_TYPE.TEXT ? nextValue : target.text_value;
      const nextNoteText =
        target.content_type === CONTENT_TYPE.TEXT ? (target.note_text ?? null)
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
    async (text: string, targetLibraryId: LibraryId) => {
      const newContent = await createContent(
        targetLibraryId,
        CONTENT_TYPE.TEXT,
        text,
        null, // imagePath
        null, // noteText
        null, // videoPath
        null, // audioPath
      );

      try {
        const refreshedContents = await getContents(targetLibraryId);
        const contentDataState = useContentDataStore.getState();

        contentDataState.setContents(mergeRefreshedLibrariesContents(contentDataState.contents, refreshedContents));
      } catch (refreshError) {
        console.error("Failed to refresh library after save as new content:", refreshError);
        const contentDataState = useContentDataStore.getState();

        contentDataState.setContents(insertContentWithPositionShift(contentDataState.contents, newContent));
      }
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
    },
    [setLastAddedContentId],
  );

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
