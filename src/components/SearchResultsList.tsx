import React from "react";
import { updateContent as updateContentApi } from "../api";
import { useI18n } from "../i18n";
import { CONTENT_TYPE } from "../constants/contentType";
import type { Content, ContentId, LibraryId } from "../types";
import type { AiEngineConfig } from "../types/ai";
import type { SearchResultsSortMode } from "../utils/contentSearch";
import { List, type ListImperativeAPI } from "react-window";
import { VirtualizedContentRow } from "./ContentList/VirtualizedContentRow";
import type { VirtualizedRowProps } from "./ContentList/types";
import { resolveSwapSourceStarred } from "../utils/contentReorder";
import { duplicateContents } from "../utils/duplicateContents";
import { TEXT_ROW_HEIGHT, getContentRowHeight } from "./ContentList/constants";
import { ScrollEdgeIndicators } from "./ScrollEdgeIndicators";
import { executeOrderedContentInsert } from "../utils/insertExecution";
import { resolveOrderedSelectionActionContentIds } from "../utils/actionTargets";
import { updateContentsPositions } from "../api";
import { useContentSortMode, useContentDataStore, useModalStore, useInputModeStore, useLayoutMode } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import { useResolvedElement } from "../hooks/useResolvedElement";
import { useContentListActions } from "../hooks/useContentListActions";
import { orderSearchResultStarToggleUpdates } from "../utils/starToggle";
import { resolveEffectiveLayoutMode } from "../utils/layoutMode";

interface SearchResultsListProps {
  results: Content[];
  selectedContentId: ContentId | null;
  height: number;
  containerWidth?: number;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  sortMode?: SearchResultsSortMode;
  onSelectResult: (
    content: Content,
    options?: { ctrlKey?: boolean; shiftKey?: boolean; isNavigation?: boolean },
  ) => void;
}

export const SearchResultsList: React.FC<SearchResultsListProps> = ({
  results,
  selectedContentId,
  height,
  containerWidth,
  showContentItemTooltip,
  aiEngineConfig,
  sortMode = "global-search-recent",
  onSelectResult,
}) => {
  const { t } = useI18n();
  const contentSortMode = useContentSortMode();
  const layoutMode = useLayoutMode();
  const effectiveWidth =
    containerWidth ?? (typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 800);
  const effectiveLayoutMode = resolveEffectiveLayoutMode(layoutMode, effectiveWidth);
  const gridColumns = effectiveLayoutMode === "split" ? 2 : 1;
  const [gridScrollContainer, setGridScrollContainer] = React.useState<HTMLDivElement | null>(null);
  const inputMode = useInputModeStore((state) => state.inputMode);
  const updateContent = useContentDataStore((state) => state.updateContent);
  const focusContentId = useContentDataStore((state) => state.focusContentId);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const openModal = useModalStore((state) => state.openModal);
  const openEditContentModal = React.useCallback(
    (contentId: ContentId) => openModal("editContent", { contentId }),
    [openModal],
  );
  const openDeleteContentModal = React.useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => openModal("deleteContent", { contentId, contentIds }),
    [openModal],
  );

  const [aiOverlayOpenContentId, setAiOverlayOpenContentId] = React.useState<ContentId | null>(null);
  const handleAiOverlayVisibilityChange = React.useCallback((contentId: ContentId, open: boolean) => {
    setAiOverlayOpenContentId((previous) => {
      if (open) {
        return contentId;
      }
      return previous === contentId ? null : previous;
    });
  }, []);

  const listRef = React.useRef<ListImperativeAPI | null>(null);
  const activeScrollContainer = useResolvedElement(
    React.useCallback(() => {
      const element = listRef.current?.element ?? null;
      return element?.isConnected ? element : null;
    }, []),
    [results.length],
  );

  const orderedSelectedContentIds = React.useMemo(
    () => (selectionScope === "search-results" ? selectedContentIds : []),
    [selectedContentIds, selectionScope],
  );
  const resultContentIds = React.useMemo(() => results.map((content) => content.id), [results]);
  const orderedSelectedContentIdsRef = React.useRef(orderedSelectedContentIds);
  const resultContentIdsRef = React.useRef(resultContentIds);
  React.useEffect(() => {
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    resultContentIdsRef.current = resultContentIds;
  }, [orderedSelectedContentIds, resultContentIds]);

  const contentById = React.useMemo(() => {
    const map = new Map<ContentId, Content>();
    for (const content of results) {
      map.set(content.id, content);
    }
    return map;
  }, [results]);
  const contentIdToIndex = React.useMemo(() => {
    const map = new Map<ContentId, number>();
    for (const [index, content] of results.entries()) {
      map.set(content.id, index);
    }
    return map;
  }, [results]);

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
    handleDragDropReorder,
    handleListBackgroundMouseDown,
    handleMiddleClickInsert,
    pruneSelectedContentIds,
  } = useContentListActions({
    scope: "search-results",
    contents: results,
    contentById,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    orderedVisibleContentIdsRef: resultContentIdsRef,
    inputMode,
    orderStarToggleUpdates: React.useCallback(
      (targetContents: Content[]) => orderSearchResultStarToggleUpdates(targetContents, sortMode),
      [sortMode],
    ),
    resolveSwapSourceLibraryId: React.useCallback((newIds: ContentId[], contentById: Map<ContentId, Content>) => {
      const sourceLibraryIds = new Set(
        newIds.map((id) => contentById.get(id)?.library_id).filter((id): id is LibraryId => id != null),
      );
      return sourceLibraryIds.size === 1 ? sourceLibraryIds.values().next().value : null;
    }, []),
    persistPositions: React.useCallback(
      (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) =>
        updateContentsPositions(libraryId, positions),
      [],
    ),
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
    columns: gridColumns,
    filterInteractiveMiddleClick: true,
  });

  React.useEffect(() => {
    pruneSelectedContentIds();
  }, [results, pruneSelectedContentIds]);

  // ============================================================
  // Component-specific actions (not shared with ContentList)
  // ============================================================

  // ponytail: local helper — same expression appeared 4× across action handlers
  const resolveTargetIds = (contentId: ContentId, contentIds?: ContentId[]) =>
    contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current);

  const actions = React.useMemo(
    () => ({
      onToggleStar: handleToggleStar,
      onEdit: openEditContentModal,
      onInsert: async (contentId: ContentId, contentIds?: ContentId[]) => {
        const orderedContents = resolveTargetIds(contentId, contentIds).map((id) => contentById.get(id) ?? null);

        try {
          await executeOrderedContentInsert(orderedContents);
        } catch (error) {
          console.error("[SearchResultsList] Context menu insert failed:", error);
        }
      },
      onDelete: (contentId: ContentId, contentIds?: ContentId[]) => {
        openDeleteContentModal(contentId, resolveTargetIds(contentId, contentIds));
      },
      onDuplicate: async (contentId: ContentId, contentIds?: ContentId[]) => {
        const sources = resolveTargetIds(contentId, contentIds)
          .map((id) => contentById.get(id))
          .filter((c): c is Content => !!c);
        await duplicateContents(sources, { t, logPrefix: "SearchResultsList" });
      },
      onApplyAiResult: async (contentId: ContentId, nextValue: string) => {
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

        const updates = {
          text_value: updated.text_value,
          note_text: updated.note_text,
          updated_at: updated.updated_at,
        };

        updateContent(contentId, updates);
      },
      onSwapActivate: handleSwapActivate,
      onSwapExecute: handleSwapExecute,
    }),
    [
      handleToggleStar,
      handleSwapActivate,
      handleSwapExecute,
      contentById,
      openDeleteContentModal,
      openEditContentModal,
      updateContent,
      t,
    ],
  );

  const handleContextMenuOpen = React.useCallback(
    (contentId: ContentId) => {
      if (orderedSelectedContentIdsRef.current.includes(contentId)) {
        return [...orderedSelectedContentIdsRef.current];
      }

      const targetContent = contentById.get(contentId);
      if (!targetContent) {
        return [contentId];
      }

      orderedSelectedContentIdsRef.current = [contentId];
      onSelectResult(targetContent);
      return [contentId];
    },
    [contentById, onSelectResult],
  );

  // ponytail: adapter — VirtualizedContentRow calls onSelect(contentId, event),
  // SearchResultsList needs onSelectResult(content, { ctrlKey, shiftKey }).
  // Also handles data-suppress-next-row-click (same as ContentList's handleSelect).
  const handleRowSelect = React.useCallback(
    (contentId: ContentId, event: React.MouseEvent<HTMLDivElement>) => {
      const rowElement = event.currentTarget;
      if (rowElement.getAttribute("data-suppress-next-row-click") === "true") {
        rowElement.removeAttribute("data-suppress-next-row-click");
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const content = contentById.get(contentId);
      if (content) {
        onSelectResult(content, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey });
      }
    },
    [contentById, onSelectResult],
  );

  const isSwapSourceStarred = React.useMemo(
    () => resolveSwapSourceStarred(swapSourceContentIds, contentById),
    [swapSourceContentIds, contentById],
  );

  const rowHeights = React.useMemo(() => results.map(getContentRowHeight), [results]);
  const getRowHeight = React.useCallback((index: number) => rowHeights[index] ?? TEXT_ROW_HEIGHT, [rowHeights]);

  const rowProps = React.useMemo<VirtualizedRowProps>(
    () => ({
      sortedContents: results,
      // ponytail: unused by VirtualizedContentRow, search is cross-library
      libraryId: 0 as LibraryId,
      aiOverlayOpenContentId,
      selectedContentId,
      focusContentId,
      selectedContentIds: orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      onSelect: handleRowSelect,
      onMiddleClickInsert: handleMiddleClickInsert,
      onToggleStar: actions.onToggleStar,
      onEdit: actions.onEdit,
      onInsert: actions.onInsert,
      onDelete: actions.onDelete,
      onDuplicate: actions.onDuplicate,
      onApplyAiResult: actions.onApplyAiResult,
      onAiOverlayVisibilityChange: handleAiOverlayVisibilityChange,
      onContextMenuOpen: handleContextMenuOpen,
      updatingStarIds,
      contentSortMode,
      swapSourceContentIds,
      isSwapSourceStarred,
      onSwapActivate: actions.onSwapActivate,
      onSwapExecute: actions.onSwapExecute,
      onDragDropReorder: handleDragDropReorder,
    }),
    [
      results,
      aiOverlayOpenContentId,
      selectedContentId,
      focusContentId,
      orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      handleRowSelect,
      handleMiddleClickInsert,
      actions,
      handleAiOverlayVisibilityChange,
      handleContextMenuOpen,
      updatingStarIds,
      contentSortMode,
      swapSourceContentIds,
      isSwapSourceStarred,
      handleDragDropReorder,
    ],
  );

  React.useEffect(() => {
    // ponytail: focus tracks the moving edge during shift+arrow range extension
    const targetId = focusContentId ?? selectedContentId;
    if (targetId === null) {
      return;
    }

    if (effectiveLayoutMode === "split") {
      const cardEl = gridScrollContainer?.querySelector<HTMLElement>(`[data-content-id="${targetId}"]`);
      cardEl?.scrollIntoView?.({ block: "nearest" });
      return;
    }

    const index = contentIdToIndex.get(targetId);
    if (index === undefined) {
      return;
    }

    listRef.current?.scrollToRow({ index, align: "center" });
  }, [results, selectedContentId, focusContentId, contentIdToIndex, effectiveLayoutMode, gridScrollContainer]);

  if (results.length === 0) {
    return (
      <div className="w-full rounded-l-xl bg-surface p-4 text-xs text-foreground perfect-flat" style={{ height }}>
        {t("searchResults.noResults")}
      </div>
    );
  }

  return (
    <div
      className="relative w-full"
      style={{ height }}
      onMouseDownCapture={handleListBackgroundMouseDown}
      data-layout-mode={effectiveLayoutMode}
    >
      {effectiveLayoutMode === "split" ?
        <div
          ref={setGridScrollContainer}
          data-testid="search-results-grid-split"
          data-layout-mode="split"
          className="w-full overflow-y-auto scrollbar-hide pr-4"
          style={{ height }}
        >
          <div role="list" className="grid gap-3 pb-2" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            {results.map((content, index) => (
              <VirtualizedContentRow
                key={content.id}
                index={index}
                style={{}}
                ariaAttributes={{ "aria-posinset": index + 1, "aria-setsize": results.length, role: "listitem" }}
                {...rowProps}
                isGridCard
              />
            ))}
          </div>
        </div>
      : <List
          listRef={listRef}
          defaultHeight={height}
          rowCount={results.length}
          rowHeight={getRowHeight}
          rowComponent={VirtualizedContentRow}
          rowProps={rowProps}
          overscanCount={2}
          className="scrollbar-hide"
        />
      }

      <ScrollEdgeIndicators
        scrollContainer={effectiveLayoutMode === "split" ? gridScrollContainer : activeScrollContainer}
        isEmpty={false}
      />
    </div>
  );
};
