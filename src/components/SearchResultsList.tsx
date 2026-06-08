import React from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import { CONTENT_TYPE } from "../constants/contentType";
import type { Content, ContentId, LibraryId } from "../types";
import type { AiEngineConfig } from "../types/ai";
import type { SearchResultsSortMode } from "../utils/contentSearch";
import { BaseContentItem } from "./ContentList";
import { ROW_GAP, TEXT_ROW_HEIGHT } from "./ContentList/constants";
import { MoreContentIndicator, TopContentIndicator } from "./ScrollEdgeIndicators";
import { executeOrderedContentInsert } from "../utils/insertExecution";
import { playSound } from "../utils/sound";
import {
  resolveDeleteTargetContentIds,
  resolveInsertTargetContentIds,
  resolveMoveTargetContentIds,
} from "../utils/moveSelection";
import { updateContentsPositions } from "../api";
import {
  useContentSortMode,
  useContentDataStore,
  useModalStore,
  useNotificationStore,
  useInputModeStore,
} from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import { useResolvedElement } from "../hooks/useResolvedElement";
import { resolveStarToggleTargetContentIds } from "../utils/starToggle";
import { useContentListActions } from "../hooks/useContentListActions";
import { orderSearchResultStarToggleUpdates } from "../utils/starToggle";

interface SearchResultsListProps {
  results: Content[];
  selectedContentId: ContentId | null;
  height: number;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  sortMode?: SearchResultsSortMode;
  onSelectResult: (content: Content, options?: { ctrlKey?: boolean; shiftKey?: boolean }) => void;
}

function getSearchResultRowHeight(content: Content): number {
  const isMediaWithPreview =
    content.content_type === CONTENT_TYPE.IMAGE ||
    (content.content_type === CONTENT_TYPE.VIDEO && content.video_path) ||
    (content.content_type === CONTENT_TYPE.AUDIO && content.audio_path) ||
    (content.content_type === CONTENT_TYPE.URL && content.thumbnail_path);

  return isMediaWithPreview ? TEXT_ROW_HEIGHT * 2 + ROW_GAP : TEXT_ROW_HEIGHT;
}

export const SearchResultsList: React.FC<SearchResultsListProps> = ({
  results,
  selectedContentId,
  height,
  showContentItemTooltip,
  aiEngineConfig,
  sortMode = "global-search-recent",
  onSelectResult,
}) => {
  const { t } = useI18n();
  const contentSortMode = useContentSortMode();
  const inputMode = useInputModeStore((state) => state.inputMode);
  const updateContent = useContentDataStore((state) => state.updateContent);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const openModal = useModalStore((state) => state.openModal);
  const openEditContentModal = React.useCallback(
    (contentId: ContentId) => openModal("editContent", { contentId }),
    [openModal],
  );
  const openMoveContentModal = React.useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => openModal("moveContent", { contentId, contentIds }),
    [openModal],
  );
  const openDeleteContentModal = React.useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => openModal("deleteContent", { contentId, contentIds }),
    [openModal],
  );

  const resultsContainerRef = React.useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const activeScrollContainer = useResolvedElement(
    React.useCallback(() => {
      const element = scrollContainerRef.current;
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

  const inputModeRef = React.useRef(inputMode);
  React.useEffect(() => {
    inputModeRef.current = inputMode;
  }, [inputMode]);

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
    scope: "search-results",
    contents: results,
    contentById,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    contentByIdRef: { current: contentById } as React.MutableRefObject<Map<ContentId, Content>>,
    orderedVisibleContentIdsRef: resultContentIdsRef,
    inputMode,
    inputModeRef,
    libraryId: null, // Cross-library view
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
    persistPositionsByLibrary: React.useCallback(
      async (changes: Map<LibraryId, Array<{ id: ContentId; position: number }>>) => {
        await Promise.all(
          [...changes.entries()].map(([libId, positions]) => updateContentsPositions(libId, positions)),
        );
      },
      [],
    ),
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
    filterInteractiveMiddleClick: true,
  });

  // Prune selected content IDs when results change
  React.useEffect(() => {
    pruneSelectedContentIds();
  }, [results, pruneSelectedContentIds]);

  // ============================================================
  // Component-specific actions (not shared with ContentList)
  // ============================================================

  const actions = React.useMemo(
    () => ({
      onToggleStar: handleToggleStar,
      onEdit: (contentId: ContentId) => {
        openEditContentModal(contentId);
      },
      onInsert: async (contentId: ContentId, contentIds?: ContentId[]) => {
        const targetContentIds =
          contentIds ?? resolveInsertTargetContentIds(contentId, orderedSelectedContentIdsRef.current);
        const orderedContents = targetContentIds.map((id) => contentById.get(id) ?? null);

        try {
          const result = await executeOrderedContentInsert(orderedContents);
          if (result?.success) {
            playSound("/sounds/success-2.mp3");
          }
        } catch (error) {
          console.error("[SearchResultsList] Context menu insert failed:", error);
        }
      },
      onMove: (contentId: ContentId, contentIds?: ContentId[]) => {
        openMoveContentModal(
          contentId,
          contentIds ?? resolveMoveTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
        );
      },
      onDelete: (contentId: ContentId, contentIds?: ContentId[]) => {
        openDeleteContentModal(
          contentId,
          contentIds ?? resolveDeleteTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
        );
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
      openMoveContentModal,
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

  // Keep search/filter navigation aligned with main content list:
  // when selection changes (keyboard or click), ensure the selected row stays visible.
  React.useEffect(() => {
    if (selectedContentId === null) {
      return;
    }

    const selectedRow = resultsContainerRef.current?.querySelector<HTMLElement>(
      `[data-content-id="${selectedContentId}"]`,
    );
    selectedRow?.scrollIntoView({ block: "nearest" });
  }, [results, selectedContentId]);

  const handleItemKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, content: Content) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        target !== event.currentTarget &&
        target.closest('button, a, input, textarea, select, [role="switch"], [contenteditable="true"]')
      ) {
        return;
      }

      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      if (event.key === " ") {
        event.preventDefault();
        onSelectResult(content, { ctrlKey: false, shiftKey: false });
        return;
      }

      // Keep Enter aligned with the global quick-insert contract:
      // do not collapse ordered search-result selection here.
    },
    [onSelectResult],
  );

  if (results.length === 0) {
    return (
      <div
        className="w-full rounded-l-xl bg-surface p-4 text-sm text-foreground-variant perfect-flat"
        style={{ height }}
      >
        {t("searchResults.noResults")}
      </div>
    );
  }

  return (
    <div className="relative w-full" style={{ height }}>
      <div
        ref={scrollContainerRef}
        className="w-full overflow-y-auto scrollbar-hide"
        style={{ height }}
        onMouseDownCapture={handleListBackgroundMouseDown}
      >
        <div className="w-full" ref={resultsContainerRef}>
          {results.map((content) => {
            const isSelected = orderedSelectedContentIds.includes(content.id) || selectedContentId === content.id;
            const rowHeight = getSearchResultRowHeight(content);
            const starActionTargetContentIds = resolveStarToggleTargetContentIds(content.id, orderedSelectedContentIds);
            const isSwapSourceStarred =
              swapSourceContentIds.length === 1 ? (contentById.get(swapSourceContentIds[0])?.is_starred ?? null) : null;

            return (
              <div
                key={`search-result-${content.id}`}
                className="w-full box-border pb-[1px]"
                style={{ height: rowHeight }}
              >
                <BaseContentItem
                  content={content}
                  config={{
                    isSelected,
                    containerClassName: ["cursor-pointer touch-none select-none gap-3 p-3", "h-full"].join(" "),
                    containerProps: {
                      onClick: (event: React.MouseEvent<HTMLDivElement>) => {
                        if (swapSourceContentIds.length > 0 && !swapSourceContentIds.includes(content.id)) {
                          if (isSwapSourceStarred !== null && content.is_starred !== isSwapSourceStarred) {
                            playSound("/sounds/cancel-1.mp3");
                            useNotificationStore
                              .getState()
                              .enqueue({ message: t("contentItem.swapCrossGroupDisabled"), type: "error" });
                            return;
                          }
                          event.preventDefault();
                          event.stopPropagation();
                          void actions.onSwapExecute(content.id);
                          return;
                        }

                        if (event.currentTarget.getAttribute("data-suppress-next-row-click") === "true") {
                          event.currentTarget.removeAttribute("data-suppress-next-row-click");
                          event.preventDefault();
                          event.stopPropagation();
                          return;
                        }

                        onSelectResult(content, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey });
                      },
                      onMouseDownCapture: (event: React.MouseEvent<HTMLDivElement>) => {
                        void handleMiddleClickInsert(content.id, event);
                      },
                      onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => handleItemKeyDown(event, content),
                      role: "button",
                      tabIndex: 0,
                      "aria-label": `Search result ${content.rapid_id ?? content.id}`,
                    },
                  }}
                  actions={actions}
                  isStarUpdating={updatingStarIds.has(content.id)}
                  showContentItemTooltip={showContentItemTooltip}
                  aiEngineConfig={aiEngineConfig}
                  starActionTargetContentIds={starActionTargetContentIds}
                  resolveStarActionLabel={resolveStarActionLabel}
                  onContextMenuOpen={handleContextMenuOpen}
                  contentSortMode={contentSortMode}
                  swapSourceContentIds={swapSourceContentIds}
                  isSwapSourceStarred={isSwapSourceStarred}
                />
              </div>
            );
          })}
        </div>
      </div>

      <TopContentIndicator scrollContainer={activeScrollContainer} isEmpty={false} />
      <MoreContentIndicator scrollContainer={activeScrollContainer} isEmpty={false} />
    </div>
  );
};
