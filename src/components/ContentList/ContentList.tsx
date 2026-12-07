import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  useLayoutMode,
} from "../../store";
import {
  selectSingleContent,
  setContentFocusId,
  getSelectionSnapshot,
  toggleSingleContent,
  toggleCtrlSelectedContent,
  selectRangeContent,
  extendRangeContent,
} from "../../store/stateActions";
import { useContentListActions } from "../../hooks/useContentListActions";
import {
  createContent,
  getContents,
  updateContent as updateContentApi,
  updateContentsPositions as updateContentsPositionsApi,
} from "../../api";
import { sortContentsForDisplay, resolveSwapSourceStarred } from "../../utils/contentReorder";
import { executeOrderedContentInsert } from "../../utils/insertExecution";
import { resolveOrderedSelectionActionContentIds } from "../../utils/actionTargets";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";
import { duplicateContents } from "../../utils/duplicateContents";
import { isDesktopE2EMode } from "../../utils/desktopE2E";
import { resolveEffectiveLayoutMode } from "../../utils/layoutMode";

import { VirtualizedContentRow } from "./VirtualizedContentRow";
import { ScrollEdgeIndicators } from "../ScrollEdgeIndicators";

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
  containerWidth,
  isLoading = false,
  errorMessage = null,
  showContentItemTooltip = false,
}) => {
  const { t } = useI18n();
  const layoutMode = useLayoutMode();
  const effectiveWidth =
    containerWidth ?? (typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 800);
  const effectiveLayoutMode = resolveEffectiveLayoutMode(layoutMode, effectiveWidth);
  const gridColumns = effectiveLayoutMode === "split" ? 2 : 1;
  const [gridScrollContainer, setGridScrollContainer] = useState<HTMLDivElement | null>(null);

  const selectedContentId = useContentDataStore((state) => state.selectedContentId);
  const focusContentId = useContentDataStore((state) => state.focusContentId);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const updateContent = useContentDataStore((state) => state.updateContent);
  const lastAddedContentId = useContentUiStore((state) => state.lastAddedContentId);
  const clearLastAddedContentId = useContentUiStore((state) => state.clearLastAddedContentId);
  const setLastAddedContentId = useContentUiStore((state) => state.setLastAddedContentId);
  const inputMode = useInputModeStore((state) => state.inputMode);
  const openModal = useModalStore((state) => state.openModal);
  const openEditContentModal = useCallback(
    (contentId: ContentId) => openModal("editContent", { contentId }),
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

  useEffect(() => {
    if (!isDesktopE2EMode() || selectedContentId === null) return;
    document.getElementById(`desktop-e2e-content-${selectedContentId}`)?.focus({ preventScroll: true });
  }, [selectedContentId, sortedContents]);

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

  const { contentByIdRef, orderedSelectedContentIdsRef, sortedContentIdsRef } = useContentListRefs({
    contentById,
    orderedSelectedContentIds,
    sortedContentIds,
  });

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
        columns: gridColumns,
      });
      if (!plan) return;

      if (plan.mode === "range") {
        selectRangeContent(plan.targetId, sortedContentIds, "content-list");
      } else {
        // Keyboard navigation must never toggle (deselect) the target — it
        // always lands on the target as a single selection. This collapses a
        // multi-selection to the navigated row, and keeps the row selected
        // when navigation lands on the already-only-selected item (e.g. Home
        // while at the first row, or any key in a single-item list).
        selectSingleContent(plan.targetId, "content-list");
      }
      setContentFocusId(plan.targetId);
    },
    [contentIdToSortedIndex, sortedContents, sortedContentIds, gridColumns],
  );

  const { listRef, scrollContainer, handleRowsRendered } = useSelectionScrollSync({
    libraryId,
    sortedContentsLength: sortedContents.length,
    contentIdToSortedIndex,
    insertionOffsets,
    height,
    // ponytail: focus tracks the moving edge during shift+arrow range extension;
    // scroll follows focus, not the anchor, so the view stays with the keyboard cursor.
    scrollTargetId: focusContentId ?? selectedContentId,
    lastAddedContentId,
    clearLastAddedContentId,
  });

  useEffect(() => {
    if (effectiveLayoutMode !== "split" || !gridScrollContainer) return;
    const targetId = focusContentId ?? selectedContentId;
    if (targetId === null) return;
    const cardEl = gridScrollContainer.querySelector<HTMLElement>(`[data-content-id="${targetId}"]`);
    cardEl?.scrollIntoView?.({ block: "nearest" });
  }, [effectiveLayoutMode, gridScrollContainer, focusContentId, selectedContentId]);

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
        nextSelectedContentIds = extendRangeContent(contentId, sortedContentIdsRef.current, "content-list");
      } else if (isShift) {
        nextSelectedContentIds = selectRangeContent(contentId, sortedContentIdsRef.current, "content-list");
      } else if (isCtrl) {
        nextSelectedContentIds = toggleCtrlSelectedContent(contentId, "content-list");
      } else {
        nextSelectedContentIds = toggleSingleContent(contentId, "content-list");
      }

      const nextSelectedContentId = nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null;
      setContentFocusId(contentId);
      if (nextSelectedContentId === null) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
    },
    [sortedContentIdsRef],
  );

  const {
    handleToggleStar,
    resolveStarActionLabel,
    swapSourceContentIds,
    updatingStarIds,
    handleSwapActivate,
    handleSwapExecute,
    handleDragDropReorder,
    handleListBackgroundMouseDown,
    handleMiddleClickInsert,
    pruneSelectedContentIds,
  } = useContentListActions({
    scope: "content-list",
    contents: sortedContents,
    contentById,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    orderedVisibleContentIdsRef: sortedContentIdsRef,
    inputMode,
    resolveSwapSourceLibraryId: useCallback(
      (_newIds: ContentId[], _contentById: Map<ContentId, Content>) => libraryId,
      [libraryId],
    ),
    persistPositions: useCallback(
      (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) =>
        updateContentsPositionsApi(libraryId, positions),
      [],
    ),
    navigateSelection: moveSelection,
    columns: gridColumns,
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
        contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current);
      const orderedContents = targetContentIds.map((id) => contentByIdRef.current.get(id) ?? null);

      try {
        await executeOrderedContentInsert(orderedContents);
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
        contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current),
      );
    },
    [openDeleteContentModal, orderedSelectedContentIdsRef],
  );

  const handleDuplicate = useCallback(
    async (contentId: ContentId, contentIds?: ContentId[]) => {
      const targetContentIds =
        contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current);
      const sources = targetContentIds.map((id) => contentByIdRef.current.get(id)).filter((c): c is Content => !!c);
      await duplicateContents(sources, {
        t,
        logPrefix: "ContentList",
        onCreatedIds: (ids) => {
          const lastId = ids.at(-1);
          if (lastId !== undefined) {
            setLastAddedContentId(lastId);
            selectSingleContent(lastId, "content-list");
          }
        },
      });
    },
    [contentByIdRef, orderedSelectedContentIdsRef, setLastAddedContentId, t],
  );

  // Keyboard shortcut: Cmd/Ctrl+D duplicates the currently selected content.
  const handleDuplicateRef = useRef(handleDuplicate);
  handleDuplicateRef.current = handleDuplicate;
  useEffect(() => {
    const handleDuplicateShortcut = (event: Event) => {
      const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
      if (currentSelectedContentId === null) {
        return;
      }
      const { selectedContentIds, selectionScope } = useSelectionStore.getState();
      const targetContentIds = selectionScope === "content-list" ? selectedContentIds : [];
      void handleDuplicateRef.current(currentSelectedContentId, targetContentIds);
    };

    window.addEventListener("content-list:duplicate", handleDuplicateShortcut);
    return () => {
      window.removeEventListener("content-list:duplicate", handleDuplicateShortcut);
    };
  }, []);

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

      const updated = await updateContentApi({
        id: contentId,
        text_value: nextTextValue,
        file_path: target.file_path ?? null,
        note_text: nextNoteText,
      });

      const updates = { text_value: updated.text_value, note_text: updated.note_text, updated_at: updated.updated_at };

      updateContent(contentId, updates);
    },
    [contentById, updateContent],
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
      selectSingleContent(newContent.id, "content-list");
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
      focusContentId,
      selectedContentIds: orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      onSelect: handleSelect,
      onMiddleClickInsert: handleMiddleClickInsert,
      onToggleStar: handleToggleStar,
      onEdit: handleEdit,
      onInsert: handleInsert,
      onDelete: handleDelete,
      onDuplicate: handleDuplicate,
      onApplyAiResult: handleApplyAiResult,
      onAiOverlayVisibilityChange: handleAiOverlayVisibilityChange,
      onContextMenuOpen: handleContextMenuOpen,
      onSaveAsNewContent: handleSaveAsNewContent,
      updatingStarIds,
      contentSortMode,
      swapSourceContentIds,
      isSwapSourceStarred: resolveSwapSourceStarred(swapSourceContentIds, contentById),
      onSwapActivate: handleSwapActivate,
      onSwapExecute: handleSwapExecute,
      onDragDropReorder: handleDragDropReorder,
    }),
    [
      sortedContents,
      libraryId,
      aiOverlayOpenContentId,
      selectedContentId,
      focusContentId,
      orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      handleSelect,
      handleMiddleClickInsert,
      handleToggleStar,
      handleEdit,
      handleInsert,
      handleDelete,
      handleDuplicate,
      handleApplyAiResult,
      handleAiOverlayVisibilityChange,
      handleContextMenuOpen,
      handleSaveAsNewContent,
      updatingStarIds,
      contentSortMode,
      swapSourceContentIds,
      handleSwapActivate,
      handleSwapExecute,
      handleDragDropReorder,
      contents,
    ],
  );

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
              <p className="mt-2 text-foreground text-xs">{t("contentList.moving")}</p>
            </div>
          )}
          {errorMessage && (
            <div className="bg-destructive/20 text-destructive text-xs p-4 rounded-xl perfect-flat">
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
      data-layout-mode={effectiveLayoutMode}
    >
      {effectiveLayoutMode === "split" ?
        <div
          ref={setGridScrollContainer}
          data-testid="content-grid-split"
          data-layout-mode="split"
          className="w-full overflow-y-auto scrollbar-hide pr-4"
          style={{ height: height }}
        >
          <div
            role="list"
            data-testid="content-grid-split-inner"
            className="grid gap-3 pb-2"
            style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}
          >
            {sortedContents.map((content, index) => (
              <VirtualizedContentRow
                key={content.id}
                index={index}
                style={{}}
                ariaAttributes={{ "aria-posinset": index + 1, "aria-setsize": sortedContents.length, role: "listitem" }}
                {...rowProps}
                isGridCard
              />
            ))}
          </div>
        </div>
      : <List
          key={`library-management-bar-${libraryId}`}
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
      }

      <ScrollEdgeIndicators
        scrollContainer={effectiveLayoutMode === "split" ? gridScrollContainer : scrollContainer}
        isEmpty={false}
      />

      {(isLoading || errorMessage) && (
        <div className="w-full overflow-y-auto scrollbar-hide flex flex-col gap-4">
          {isLoading && (
            <div className="flex flex-col items-center justify-center">
              <div
                className="animate-spin h-8 w-8 border-b-2 rounded-full border-secondary border-t-transparent"
                style={{ animation: "spin 1s linear infinite" }}
              />
              <p className="mt-2 text-foreground text-xs">{t("contentList.moving")}</p>
            </div>
          )}
          {errorMessage && (
            <div className="bg-destructive/20 text-destructive text-xs p-4 rounded-xl perfect-flat">
              {t("contentList.failedToMove", { message: errorMessage })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
