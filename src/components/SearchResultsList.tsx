import React from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import { CONTENT_TYPE } from "../constants/contentType";
import type { Content, ContentId, LibraryId } from "../types";
import type { AiEngineConfig } from "../types/ai";
import type { SearchResultsSortMode } from "../utils/contentSearch";
import { BaseContentItem } from "./ContentList";
import { resolveSwapSourceStarred } from "../utils/contentReorder";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";
import { repositionAfterDuplicate } from "../utils/contentPlacement";
import { getContentRowHeight } from "./ContentList/constants";
import { ScrollEdgeIndicators } from "./ScrollEdgeIndicators";
import { executeOrderedContentInsert } from "../utils/insertExecution";
import { playSound } from "../utils/sound";
import { resolveOrderedSelectionActionContentIds } from "../utils/moveSelection";
import { createContent, getContents, setContentTags, updateContentsPositions } from "../api";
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
  onSelectResult: (
    content: Content,
    options?: { ctrlKey?: boolean; shiftKey?: boolean; isNavigation?: boolean },
  ) => void;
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

  const [aiOverlayOpenContentId, setAiOverlayOpenContentId] = React.useState<ContentId | null>(null);
  const handleAiOverlayVisibilityChange = React.useCallback((contentId: ContentId, open: boolean) => {
    setAiOverlayOpenContentId((previous) => {
      if (open) {
        return contentId;
      }
      return previous === contentId ? null : previous;
    });
  }, []);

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
    libraryId: null,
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
          contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current);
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
          contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current),
        );
      },
      onDelete: (contentId: ContentId, contentIds?: ContentId[]) => {
        openDeleteContentModal(
          contentId,
          contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current),
        );
      },
      onDuplicate: async (contentId: ContentId, contentIds?: ContentId[]) => {
        const targetContentIds =
          contentIds ?? resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIdsRef.current);
        const sources = targetContentIds.map((id) => contentById.get(id)).filter((c): c is Content => !!c);
        if (sources.length === 0) return;

        const copyBySourceId = new Map<ContentId, ContentId>();
        try {
          for (const source of sources) {
            const created = await createContent(
              source.library_id,
              source.content_type,
              source.text_value,
              source.file_path ?? null,
              source.note_text ?? null,
              source.url_value ?? null,
              source.thumbnail_path ?? null,
              null, // ponytail: rapid_alias intentionally not copied per requirement
            );
            if (source.is_starred) {
              const { invoke } = await import("@tauri-apps/api/core");
              await invoke("update_content_starred", { input: { id: created.id, is_starred: true } });
            }
            if (source.tags && source.tags.length > 0) {
              try {
                await setContentTags(created.id, source.tags);
              } catch (tagError) {
                console.error("[SearchResultsList] Failed to copy tags for duplicate:", tagError);
              }
            }
            copyBySourceId.set(source.id, created.id);
          }

          // Reposition copies next to their sources (mirrors swap rebuild)
          const affectedLibraryIds = [...new Set(sources.map((c) => c.library_id))];
          const refreshed = await Promise.all(affectedLibraryIds.map((lid) => getContents(lid)));
          const refreshedFlat = refreshed.flat();

          const changesByLibrary = new Map<LibraryId, { id: ContentId; position: number }[]>();
          const repositioned = new Map<LibraryId, Content[]>();
          for (const libId of affectedLibraryIds) {
            const libContents = refreshedFlat.filter((c) => c.library_id === libId);
            const { updated, changes } = repositionAfterDuplicate(libContents, copyBySourceId);
            repositioned.set(libId, updated);
            if (changes.length > 0) changesByLibrary.set(libId, changes);
          }

          const contentDataState = useContentDataStore.getState();
          const preRepositionContents = contentDataState.contents;
          contentDataState.setContents(
            mergeRefreshedLibrariesContents(preRepositionContents, [...repositioned.values()].flat()),
          );

          if (changesByLibrary.size > 0) {
            try {
              await Promise.all(
                [...changesByLibrary.entries()].map(([libId, changes]) => updateContentsPositions(libId, changes)),
              );
            } catch (persistError) {
              console.error("[SearchResultsList] Failed to persist duplicate positions:", persistError);
              const reFetched = await Promise.all(affectedLibraryIds.map((lid) => getContents(lid)));
              contentDataState.setContents(mergeRefreshedLibrariesContents(preRepositionContents, reFetched.flat()));
            }
          }
          playSound("/sounds/success-3.mp3");
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          useNotificationStore
            .getState()
            .enqueue({ message: t("contentItem.duplicateFailed", { message }), type: "error" });
        }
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
            file_path: target.file_path ?? null,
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

  React.useEffect(() => {
    if (selectedContentId === null) {
      return;
    }

    const selectedRow = resultsContainerRef.current?.querySelector<HTMLElement>(
      `[data-content-id="${selectedContentId}"]`,
    );
    selectedRow?.scrollIntoView({ block: "nearest" });
  }, [results, selectedContentId]);

  if (results.length === 0) {
    return (
      <div className="w-full rounded-l-xl bg-surface p-4 text-sm text-foreground perfect-flat" style={{ height }}>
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
            const rowHeight = getContentRowHeight(content);
            const starActionTargetContentIds = resolveStarToggleTargetContentIds(content.id, orderedSelectedContentIds);
            const isSwapSourceStarred = resolveSwapSourceStarred(swapSourceContentIds, contentById);
            const isAiOverlayOpenOnRow = aiOverlayOpenContentId === content.id;

            return (
              <div
                key={`search-result-${content.id}`}
                className="w-full pb-[1px] relative"
                style={{ height: rowHeight, zIndex: isAiOverlayOpenOnRow ? 80 : undefined }}
              >
                <BaseContentItem
                  content={content}
                  config={{
                    isSelected,
                    containerClassName: "cursor-pointer touch-none select-none gap-3 p-3 h-full",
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
                    },
                  }}
                  actions={actions}
                  isStarUpdating={updatingStarIds.has(content.id)}
                  showContentItemTooltip={showContentItemTooltip}
                  aiEngineConfig={aiEngineConfig}
                  starActionTargetContentIds={starActionTargetContentIds}
                  resolveStarActionLabel={resolveStarActionLabel}
                  onAiOverlayVisibilityChange={(open) => handleAiOverlayVisibilityChange(content.id, open)}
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

      <ScrollEdgeIndicators scrollContainer={activeScrollContainer} isEmpty={false} />
    </div>
  );
};
