import React from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Content } from "../types";
import type { AiEngineConfig } from "../types/ai";
import type { SearchResultsSortMode } from "../utils/contentSearch";
import { BaseContentItem } from "./ContentList";
import { DRAG_ROW_GAP, DRAG_TEXT_ROW_HEIGHT, PAGE_JUMP_SIZE } from "./ContentList/constants";
import { MoreContentIndicator, TopContentIndicator } from "./ScrollEdgeIndicators";
import {
  executeContentInsert,
  executeOrderedContentInsert,
  resolveOrderedSelectionMiddleClickInsert,
} from "../utils/insertExecution";
import {
  resolveDeleteTargetContentIds,
  resolveInsertTargetContentIds,
  resolveMoveTargetContentIds,
} from "../utils/moveSelection";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../hooks/useGlobalKeydown";
import { getContents, updateContentsPositions } from "../api/tauri";
import { useAppStore, useContentStore, useModalStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import {
  clearContentSelectionInStores,
  pruneSelectedContentIdsInStores,
} from "../store/selectedContentSync";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";
import {
  getStarToggleActionLabel,
  orderSearchResultStarToggleUpdates,
  orderStarToggleTargetContentIds,
  repositionContentsAfterStarToggles,
  resolveStarToggleTargetContentIds,
} from "../utils/starToggle";

interface SearchResultsListProps {
  results: Content[];
  selectedContentId: number | null;
  height: number;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  sortMode?: SearchResultsSortMode;
  onSelectResult: (content: Content, options?: { ctrlKey?: boolean }) => void;
}

function getSearchResultRowHeight(content: Content): number {
  const isMediaWithPreview =
    content.content_type === "image" ||
    (content.content_type === "video" && content.video_path) ||
    (content.content_type === "audio" && content.audio_path) ||
    (content.content_type === "text" && content.note_image_path);

  return isMediaWithPreview ? DRAG_TEXT_ROW_HEIGHT * 2 + DRAG_ROW_GAP : DRAG_TEXT_ROW_HEIGHT;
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
  const inputMode = useAppStore((state) => state.inputMode);
  const updateContent = useContentStore((state) => state.updateContent);
  const updateAppContent = useAppStore((state) => state.updateContent);
  const isAnyModalOpen = useModalStore((state) => state.isAnyModalOpen);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const openEditContentModal = useModalStore((state) => state.openEditContentModal);
  const openMoveContentModal = useModalStore((state) => state.openMoveContentModal);
  const openDeleteContentModal = useModalStore((state) => state.openDeleteContentModal);
  const [updatingStarIds, setUpdatingStarIds] = React.useState<Set<number>>(new Set());
  const resultsContainerRef = React.useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const [activeScrollContainer, setActiveScrollContainer] = React.useState<HTMLDivElement | null>(
    null
  );
  const resolveActiveScrollContainer = React.useCallback(() => {
    return scrollContainerRef.current?.isConnected ? scrollContainerRef.current : null;
  }, []);
  const orderedSelectedContentIds = React.useMemo(
    () => (selectionScope === "search-results" ? selectedContentIds : []),
    [selectedContentIds, selectionScope]
  );
  const resultContentIds = React.useMemo(() => results.map((content) => content.id), [results]);
  const orderedSelectedContentIdsRef = React.useRef(orderedSelectedContentIds);
  const resultContentIdsRef = React.useRef(resultContentIds);
  React.useEffect(() => {
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    resultContentIdsRef.current = resultContentIds;
  }, [orderedSelectedContentIds, resultContentIds]);

  // Sync scroll container from ref to state with retry mechanism
  React.useEffect(() => {
    let frameId = 0;
    let retries = 0;
    const maxRetries = 12;

    const syncScrollContainer = () => {
      const element = scrollContainerRef.current;
      if (element?.isConnected) {
        setActiveScrollContainer((previous) => (previous === element ? previous : element));
        return;
      }

      if (retries >= maxRetries) {
        return;
      }

      retries += 1;
      frameId = requestAnimationFrame(syncScrollContainer);
    };

    frameId = requestAnimationFrame(syncScrollContainer);
    return () => {
      if (frameId) cancelAnimationFrame(frameId);
    };
  }, [results.length]);

  React.useEffect(() => {
    pruneSelectedContentIdsInStores(
      results.map((content) => content.id),
      "search-results"
    );
  }, [results]);

  const contentById = React.useMemo(() => {
    const map = new Map<number, Content>();
    for (const content of results) {
      map.set(content.id, content);
    }
    return map;
  }, [results]);

  const contentIdToIndex = React.useMemo(() => {
    const map = new Map<number, number>();
    for (const [index, content] of results.entries()) {
      map.set(content.id, index);
    }
    return map;
  }, [results]);

  const resolveStarActionLabel = React.useCallback(
    (contentIds: number[]) => {
      const targetContents = contentIds
        .map((id) => contentById.get(id))
        .filter((content): content is Content => Boolean(content));

      return getStarToggleActionLabel(targetContents);
    },
    [contentById]
  );

  const actions = React.useMemo(
    () => ({
      onToggleStar: async (contentId: number, event: React.MouseEvent, contentIds?: number[]) => {
        event.stopPropagation();

        const targetContentIds = orderStarToggleTargetContentIds(
          contentIds?.length
            ? [...contentIds]
            : resolveStarToggleTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
          resultContentIdsRef.current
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
        const targetContentsForUpdate = orderSearchResultStarToggleUpdates(
          targetContents,
          sortMode
        );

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
              refreshedAppContents = mergeRefreshedLibrariesContents(
                refreshedAppContents,
                refreshedContents
              );
            }
            useAppStore.getState().setContents(refreshedAppContents);
            return true;
          } catch (refreshError) {
            console.error(
              "Failed to recover libraries after search-result star reorder failure:",
              refreshError
            );
            return false;
          }
        };

        try {
          const updatedContents: Content[] = [];

          for (const targetContent of targetContentsForUpdate) {
            const updated = await invoke<Content>("update_content_starred", {
              input: {
                id: targetContent.id,
                is_starred: !targetContent.is_starred,
              },
            });
            updatedContents.push(updated);
          }

          const nextContents = repositionContentsAfterStarToggles(
            currentContents,
            updatedContents,
            targetContents.map((content) => content.id)
          );
          const affectedLibraryIds = [
            ...new Set(updatedContents.map((content) => content.library_id)),
          ];
          const changedPositionsByLibrary = new Map<
            number,
            Array<{ id: number; position: number }>
          >();

          for (const affectedLibraryId of affectedLibraryIds) {
            const currentLibraryContents = currentContents.filter(
              (item) => item.library_id === affectedLibraryId
            );
            const currentPositionById = new Map(
              currentLibraryContents.map((item) => [item.id, item.position])
            );
            const nextLibraryContents = nextContents.filter(
              (item) => item.library_id === affectedLibraryId
            );
            const changedPositions = nextLibraryContents
              .filter((item) => currentPositionById.get(item.id) !== item.position)
              .map((item) => ({ id: item.id, position: item.position }));

            if (changedPositions.length > 0) {
              changedPositionsByLibrary.set(affectedLibraryId, changedPositions);
            }
          }

          appState.setContents(nextContents);

          if (changedPositionsByLibrary.size > 0) {
            try {
              await Promise.all(
                [...changedPositionsByLibrary.entries()].map(
                  ([affectedLibraryId, changedPositions]) =>
                    updateContentsPositions(affectedLibraryId, changedPositions)
                )
              );
            } catch (positionError) {
              console.error("Failed to persist star reorder from search results:", positionError);
              const recovered = await refreshAffectedLibraries(affectedLibraryIds);
              if (!recovered) {
                appState.setContents(currentContents);
              }
            }
          }
        } catch (error) {
          const successfulLibraryIds = [
            ...new Set(targetContents.map((content) => content.library_id)),
          ];
          const recovered = await refreshAffectedLibraries(successfulLibraryIds);
          if (!recovered) {
            appState.setContents(currentContents);
          }
          console.error("Failed to toggle star from search results:", error);
        } finally {
          setUpdatingStarIds((previous) => {
            const next = new Set(previous);
            targetContentIds.forEach((id) => next.delete(id));
            return next;
          });
        }
      },
      onEdit: (contentId: number) => {
        openEditContentModal(contentId);
      },
      onInsert: async (contentId: number, contentIds?: number[]) => {
        const targetContentIds =
          contentIds ??
          resolveInsertTargetContentIds(contentId, orderedSelectedContentIdsRef.current);
        const orderedContents = targetContentIds.map((id) => contentById.get(id) ?? null);

        try {
          await executeOrderedContentInsert(orderedContents);
        } catch (error) {
          console.error("[SearchResultsList] Context menu insert failed:", error);
        }
      },
      onMove: (contentId: number, contentIds?: number[]) => {
        openMoveContentModal(
          contentId,
          contentIds ?? resolveMoveTargetContentIds(contentId, orderedSelectedContentIdsRef.current)
        );
      },
      onDelete: (contentId: number, contentIds?: number[]) => {
        openDeleteContentModal(
          contentId,
          contentIds ??
            resolveDeleteTargetContentIds(contentId, orderedSelectedContentIdsRef.current)
        );
      },
      onApplyAiResult: async (contentId: number, nextValue: string) => {
        const target = contentById.get(contentId);
        if (!target) {
          throw new Error("Content not found.");
        }

        const nextTextValue = target.content_type === "text" ? nextValue : target.text_value;
        const nextNoteText =
          target.content_type === "text"
            ? target.note_text ?? null
            : nextValue.trim()
            ? nextValue
            : null;

        const updated = await invoke<Content>("update_content", {
          input: {
            id: contentId,
            text_value: nextTextValue,
            image_path: target.image_path ?? null,
            video_path: target.video_path ?? null,
            audio_path: target.audio_path ?? null,
            note_text: nextNoteText,
            note_image_path: target.note_image_path ?? null,
          },
        });

        const updates = {
          text_value: updated.text_value,
          note_text: updated.note_text,
          updated_at: updated.updated_at,
        };

        updateContent(contentId, updates);
        updateAppContent(contentId, updates);
      },
    }),
    [
      contentById,
      openDeleteContentModal,
      openEditContentModal,
      openMoveContentModal,
      sortMode,
      updateAppContent,
      updateContent,
    ]
  );

  const handleContextMenuOpen = React.useCallback(
    (contentId: number) => {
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
    [contentById, onSelectResult]
  );

  const handleMiddleMouseDown = React.useCallback(
    async (contentId: number, event: React.MouseEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || inputMode !== "normal" || event.button !== 1) {
        return;
      }

      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('button, a, input, textarea, select, [contenteditable="true"]')) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      try {
        const content = contentById.get(contentId);
        // Search results follow the same semantic rule as the main list:
        // middle-click on any selected row inserts the full ordered selection.
        const { shouldInsertOrderedSelection, orderedContents } =
          resolveOrderedSelectionMiddleClickInsert(
            contentId,
            orderedSelectedContentIds,
            (selectedId) => contentById.get(selectedId) ?? null
          );

        if (shouldInsertOrderedSelection) {
          await executeOrderedContentInsert(orderedContents);
          return;
        }

        await executeContentInsert(contentId, { content });
      } catch (error) {
        console.error("[SearchResultsList] Middle click insert failed:", error);
      }
    },
    [contentById, inputMode, orderedSelectedContentIds]
  );

  const handleListBackgroundMouseDown = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) {
        return;
      }
      if (target.closest("[data-content-id]")) {
        return;
      }
      if (target.closest('[data-content-context-menu="true"]')) {
        return;
      }

      clearContentSelectionInStores();
    },
    []
  );

  const handleGlobalKeyDown = React.useCallback(
    (event: KeyboardEvent) => {
      if (results.length === 0 || isAnyModalOpen()) {
        return;
      }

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

      const currentIndex =
        selectedContentId !== null ? contentIdToIndex.get(selectedContentId) ?? -1 : -1;

      switch (event.key) {
        case "ArrowUp": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          const nextIndex =
            currentIndex === -1
              ? results.length - 1
              : (currentIndex - 1 + results.length) % results.length;
          onSelectResult(results[nextIndex], { ctrlKey: false });
          break;
        }
        case "ArrowDown": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % results.length;
          onSelectResult(results[nextIndex], { ctrlKey: false });
          break;
        }
        case "Home": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          onSelectResult(results[0], { ctrlKey: false });
          break;
        }
        case "End": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          onSelectResult(results[results.length - 1], { ctrlKey: false });
          break;
        }
        case "PageUp": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          const nextIndex = currentIndex === -1 ? 0 : Math.max(0, currentIndex - PAGE_JUMP_SIZE);
          onSelectResult(results[nextIndex], { ctrlKey: false });
          break;
        }
        case "PageDown": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          const nextIndex =
            currentIndex === -1
              ? Math.min(results.length - 1, PAGE_JUMP_SIZE - 1)
              : Math.min(results.length - 1, currentIndex + PAGE_JUMP_SIZE);
          onSelectResult(results[nextIndex], { ctrlKey: false });
          break;
        }
        case "Delete": {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (selectedContentId !== null) {
            const {
              selectedContentIds: latestSelectedContentIds,
              selectionScope: latestSelectionScope,
            } = useSelectionStore.getState();
            openDeleteContentModal(
              selectedContentId,
              resolveDeleteTargetContentIds(
                selectedContentId,
                latestSelectionScope === "search-results" ? latestSelectedContentIds : []
              )
            );
          }
          break;
        }
      }
    },
    [
      contentIdToIndex,
      isAnyModalOpen,
      onSelectResult,
      results,
      selectedContentId,
      openDeleteContentModal,
    ]
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 20 });

  // Keep search/filter navigation aligned with main content list:
  // when selection changes (keyboard or click), ensure the selected row stays visible.
  React.useEffect(() => {
    if (selectedContentId === null) {
      return;
    }

    const selectedRow = resultsContainerRef.current?.querySelector<HTMLElement>(
      `[data-content-id="${selectedContentId}"]`
    );
    selectedRow?.scrollIntoView({ block: "nearest" });
  }, [results, selectedContentId]);

  const handleItemKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, content: Content) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        target !== event.currentTarget &&
        target.closest(
          'button, a, input, textarea, select, [role="switch"], [contenteditable="true"]'
        )
      ) {
        return;
      }

      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      if (event.key === " ") {
        event.preventDefault();
        onSelectResult(content, { ctrlKey: false });
        return;
      }

      // Keep Enter aligned with the global quick-insert contract:
      // do not collapse ordered search-result selection here.
    },
    [onSelectResult]
  );

  if (results.length === 0) {
    return (
      <div
        className="w-full rounded-l-xl bg-surface p-4 text-sm text-foreground-variant perfect-flat"
        style={{ height }}
      >
        No matching content.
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
            const isSelected =
              orderedSelectedContentIds.includes(content.id) || selectedContentId === content.id;
            const rowHeight = getSearchResultRowHeight(content);
            const starActionTargetContentIds = resolveStarToggleTargetContentIds(
              content.id,
              orderedSelectedContentIds
            );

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
                    containerClassName: [
                      "cursor-pointer touch-none select-none gap-3 p-3",
                      "h-full",
                    ].join(" "),
                    containerProps: {
                      onClick: (event: React.MouseEvent<HTMLDivElement>) => {
                        if (
                          event.currentTarget.getAttribute("data-suppress-next-row-click") ===
                          "true"
                        ) {
                          event.currentTarget.removeAttribute("data-suppress-next-row-click");
                          event.preventDefault();
                          event.stopPropagation();
                          return;
                        }

                        onSelectResult(content, { ctrlKey: event.ctrlKey });
                      },
                      onMouseDownCapture: (event: React.MouseEvent<HTMLDivElement>) => {
                        void handleMiddleMouseDown(content.id, event);
                      },
                      onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) =>
                        handleItemKeyDown(event, content),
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
