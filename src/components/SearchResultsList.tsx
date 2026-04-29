import React from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Content } from "../types";
import type { AiEngineConfig } from "../types/ai";
import { BaseContentItem } from "./ContentList";
import { DRAG_ROW_GAP, DRAG_TEXT_ROW_HEIGHT } from "./ContentList/constants";
import { MoreContentIndicator, TopContentIndicator } from "./ScrollEdgeIndicators";
import {
  executeContentInsert,
  executeOrderedContentInsert,
  resolveOrderedSelectionMiddleClickInsert,
} from "../utils/insertExecution";
import { resolveDeleteTargetContentIds, resolveMoveTargetContentIds } from "../utils/moveSelection";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../hooks/useGlobalKeydown";
import { getContents, updateContentsPositions } from "../api/tauri";
import { useAppStore, useContentStore, useModalStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import {
  clearContentSelectionInStores,
  pruneSelectedContentIdsInStores,
} from "../store/selectedContentSync";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";
import { repositionContentsAfterStarToggle } from "../utils/contentPlacement";

interface SearchResultsListProps {
  results: Content[];
  selectedContentId: number | null;
  height: number;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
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
  const orderedSelectedContentIdsRef = React.useRef(orderedSelectedContentIds);
  React.useEffect(() => {
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
  }, [orderedSelectedContentIds]);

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

  const actions = React.useMemo(
    () => ({
      onToggleStar: async (contentId: number, event: React.MouseEvent) => {
        event.stopPropagation();

        let shouldProceed = false;
        setUpdatingStarIds((previous) => {
          if (previous.has(contentId)) {
            return previous;
          }
          const next = new Set(previous);
          next.add(contentId);
          shouldProceed = true;
          return next;
        });

        if (!shouldProceed) {
          return;
        }

        const content = contentById.get(contentId);
        if (!content) {
          setUpdatingStarIds((previous) => {
            if (!previous.has(contentId)) return previous;
            const next = new Set(previous);
            next.delete(contentId);
            return next;
          });
          return;
        }

        try {
          const updated = await invoke<Content>("update_content_starred", {
            input: {
              id: contentId,
              is_starred: !content.is_starred,
            },
          });

          const appState = useAppStore.getState();
          const currentContents = appState.contents;
          const currentLibraryContents = currentContents.filter(
            (item) => item.library_id === updated.library_id
          );
          const currentPositionById = new Map(
            currentLibraryContents.map((item) => [item.id, item.position])
          );
          const nextContents = repositionContentsAfterStarToggle(currentContents, updated);
          const nextLibraryContents = nextContents.filter(
            (item) => item.library_id === updated.library_id
          );
          const changedPositions = nextLibraryContents
            .filter((item) => currentPositionById.get(item.id) !== item.position)
            .map((item) => ({ id: item.id, position: item.position }));

          appState.setContents(nextContents);

          if (changedPositions.length > 0) {
            try {
              await updateContentsPositions(updated.library_id, changedPositions);
            } catch (positionError) {
              console.error("Failed to persist star reorder from search results:", positionError);
              try {
                const refreshedContents = await getContents(updated.library_id);
                appState.setContents(
                  mergeRefreshedLibrariesContents(
                    useAppStore.getState().contents,
                    refreshedContents
                  )
                );
              } catch (refreshError) {
                console.error(
                  "Failed to recover library after search-result star reorder failure:",
                  refreshError
                );
                appState.setContents(
                  currentContents.map((item) =>
                    item.id === contentId
                      ? {
                          ...item,
                          is_starred: updated.is_starred,
                          updated_at: updated.updated_at,
                        }
                      : item
                  )
                );
              }
            }
          }
        } catch (error) {
          console.error("Failed to toggle star from search results:", error);
        } finally {
          setUpdatingStarIds((previous) => {
            if (!previous.has(contentId)) return previous;
            const next = new Set(previous);
            next.delete(contentId);
            return next;
          });
        }
      },
      onEdit: (contentId: number) => {
        openEditContentModal(contentId);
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
