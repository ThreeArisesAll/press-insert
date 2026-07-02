import React, { useCallback, useEffect, useMemo, useState } from "react";
import { List } from "react-window";
import { useI18n } from "../../i18n";
import { Content, ContentId, LibraryId } from "../../types";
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
import {
  selectSingleContent,
  setSelectedContentId,
  setContentFocusId,
  getSelectionSnapshot,
} from "../../store/stateActions";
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

import { VirtualizedContentRow } from "./VirtualizedContentRow";
import { TopContentIndicator, MoreContentIndicator } from "../ScrollEdgeIndicators";

import type { ContentListProps, VirtualizedRowProps } from "./types";

import { TEXT_ROW_HEIGHT, PAGE_JUMP_SIZE, getContentRowHeight } from "./constants";

import { planSelectionAction, type NavigationDirection } from "./keyboardNavigation";

import { useSelectionScrollSync } from "./useSelectionScrollSync";
import { useContentListRefs } from "./useContentListRefs";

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

  const [aiOverlayOpenContentId, setAiOverlayOpenContentId] = useState<ContentId | null>(null);
  const orderedSelectedContentIds = useMemo(
    () => (selectionScope === "content-list" ? selectedContentIds : []),
    [selectedContentIds, selectionScope],
  );

  const handleAiOverlayVisibilityChange = useCallback((contentId: ContentId, open: boolean) => {
    setAiOverlayOpenContentId((previous) => {
      if (open) {
        return contentId;
      }
      return previous === contentId ? null : previous;
    });
  }, []);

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

  const contentById = useMemo(() => {
    const map = new Map<ContentId, Content>();
    for (const content of contents) {
      map.set(content.id, content);
    }
    return map;
  }, [contents]);

  const {
    toggleCtrlSelectedContentRef,
    toggleSingleContentRef,
    selectRangeContentRef,
    extendRangeContentRef,
    inputModeRef,
    contentByIdRef,
    orderedSelectedContentIdsRef,
    sortedContentIdsRef,
  } = useContentListRefs({ contentById, orderedSelectedContentIds, sortedContentIds, inputMode });

  const moveSelection = useCallback(
    (direction: NavigationDirection, shift: boolean) => {
      const { selectedContentId: currentSelectedContentId, focusContentId: currentFocusContentId } =
        getSelectionSnapshot();
      const plan = planSelectionAction({
        direction,
        shift,
        currentSelectedContentId,
        currentFocusContentId,
        contentIdToSortedIndex,
        sortedContents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      if (!plan) return;

      if (plan.mode === "range") {
        selectRangeContentRef.current(plan.targetId, sortedContentIds, "content-list");
      } else {
        toggleSingleContentRef.current(plan.targetId, "content-list");
      }
      setContentFocusId(plan.targetId);
    },
    [contentIdToSortedIndex, sortedContents, sortedContentIds, selectRangeContentRef, toggleSingleContentRef],
  );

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

  useEffect(() => {
    return () => {
      clearLastAddedContentId();
    };
  }, [libraryId, clearLastAddedContentId]);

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
        nextSelectedContentIds = extendRangeContentRef.current(contentId, sortedContentIdsRef.current, "content-list");
      } else if (isShift) {
        nextSelectedContentIds = selectRangeContentRef.current(contentId, sortedContentIdsRef.current, "content-list");
      } else if (isCtrl) {
        nextSelectedContentIds = toggleCtrlSelectedContentRef.current(contentId, "content-list");
      } else {
        nextSelectedContentIds = toggleSingleContentRef.current(contentId, "content-list");
      }

      const nextSelectedContentId = nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null;
      setContentFocusId(contentId);
      if (nextSelectedContentId === null) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
    },
    [
      extendRangeContentRef,
      selectRangeContentRef,
      toggleCtrlSelectedContentRef,
      toggleSingleContentRef,
      sortedContentIdsRef,
    ],
  );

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
    persistPositionsByLibrary: useCallback(
      async (changes: Map<LibraryId, Array<{ id: ContentId; position: number }>>) => {
        await Promise.all(
          [...changes.entries()].map(([affectedLibraryId, changedPositions]) =>
            updateContentsPositionsApi(affectedLibraryId, changedPositions),
          ),
        );
      },
      [],
    ),
    navigateSelection: moveSelection,
    blurOnBackgroundClick: true,
  });

  useEffect(() => {
    pruneSelectedContentIds();
  }, [sortedContents, pruneSelectedContentIds]);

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

      const nextSelectedContentIds = selectSingleContent(contentId, "content-list");
      orderedSelectedContentIdsRef.current = nextSelectedContentIds;
      return [...nextSelectedContentIds];
    },
    [orderedSelectedContentIdsRef],
  );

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
          file_path: target.file_path ?? null,
          note_text: nextNoteText,
        },
      });

      const updates = { text_value: updated.text_value, note_text: updated.note_text, updated_at: updated.updated_at };

      updateContent(contentId, updates);
      updateAppContent(contentId, updates);
    },
    [contentById, updateContent, updateAppContent],
  );

  const handleSaveAsNewContent = useCallback(
    async (text: string, targetLibraryId: LibraryId) => {
      const newContent = await createContent(targetLibraryId, CONTENT_TYPE.TEXT, text, null, null, null, null);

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
      setSelectedContentId(newContent.id);
    },
    [setLastAddedContentId],
  );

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

  const renderContentList = () => {
    if (!hasItems) {
      return (
        <div
          className="relative w-full h-full"
          style={{ height: height }}
          onMouseDownCapture={handleListBackgroundMouseDown}
          data-testid="content-list-container"
        >
          <div
            data-content-scroll
            className="w-full overflow-y-auto scrollbar-hide flex flex-col gap-4"
            style={{ height: height }}
          >
            {isLoading && (
              <div className="flex flex-col items-center justify-center">
                <div
                  className="animate-spin h-8 w-8 border-b-2 rounded-full border-secondary border-t-transparent"
                  style={{ animation: "spin 1s linear infinite" }}
                />
                <p className="mt-2 text-foreground text-sm">{t("contentList.moving")}</p>
              </div>
            )}
            {errorMessage && (
              <div className="bg-destructive/20 text-destructive text-sm p-4 rounded-xl perfect-flat">
                {t("contentList.failedToMove", { message: errorMessage })}
              </div>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        className="relative w-full h-full"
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
          <div className="w-full overflow-y-auto scrollbar-hide flex flex-col gap-4">
            {isLoading && (
              <div className="flex flex-col items-center justify-center">
                <div
                  className="animate-spin h-8 w-8 border-b-2 rounded-full border-secondary border-t-transparent"
                  style={{ animation: "spin 1s linear infinite" }}
                />
                <p className="mt-2 text-foreground text-sm">{t("contentList.moving")}</p>
              </div>
            )}
            {errorMessage && (
              <div className="bg-destructive/20 text-destructive text-sm p-4 rounded-xl perfect-flat">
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

export { BaseContentItem } from "./BaseContentItem";
