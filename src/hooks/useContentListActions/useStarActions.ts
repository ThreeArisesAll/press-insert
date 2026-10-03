import { useCallback, useEffect, useRef, useState } from "react";
import { setContentStarred } from "../../api";
import { useI18n } from "../../i18n";
import { Content, ContentId, LibraryId } from "../../types";
import { useContentDataStore } from "../../store/useContentDataStore";
import { playSound } from "../../utils/sound";
import { rollbackOptimisticPositions } from "./positionRollback";
import {
  getStarToggleActionLabel,
  orderStarToggleTargetContentIds,
  repositionContentsAfterStarToggles,
  resolveStarToggleTargetContentIds,
} from "../../utils/starToggle";
import { useSelectionStore } from "../../store/useSelectionStore";

export interface UseStarActionsInput {
  scope: "content-list" | "search-results";
  contentById: Map<number, Content>;
  orderedSelectedContentIdsRef: React.RefObject<ContentId[]>;
  orderedVisibleContentIdsRef: React.RefObject<ContentId[]>;
  orderStarToggleUpdates?: (contents: Content[]) => Content[];
  persistPositions: (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) => Promise<void>;
}

export interface UseStarActionsReturn {
  handleToggleStar: (contentId: number, e: React.MouseEvent, contentIds?: number[]) => Promise<void>;
  resolveStarActionLabel: (contentIds: number[]) => string;
  updatingStarIds: Set<ContentId>;
}

export function useStarActions(input: UseStarActionsInput): UseStarActionsReturn {
  const {
    scope,
    contentById,
    orderedSelectedContentIdsRef,
    orderedVisibleContentIdsRef,
    orderStarToggleUpdates,
    persistPositions,
  } = input;
  const { t } = useI18n();
  const [updatingStarIds, setUpdatingStarIds] = useState<Set<ContentId>>(new Set());
  // ponytail: ref mirrors updatingStarIds for synchronous duplicate checks.
  // The prior shouldProceed pattern set a closure var inside the setState
  // updater, but React 18 skips eager-state computation when pending renders
  // exist (e.g. focus-triggered store reloads) — the updater still runs later
  // during render, adding the id to updatingStarIds without the try/finally
  // cleanup, permanently disabling the button.
  const updatingStarIdsRef = useRef<Set<ContentId>>(new Set());

  const resolveStarActionLabel = useCallback(
    (contentIds: number[]) => {
      const targetContents = contentIds
        .map((id) => contentById.get(id))
        .filter((content): content is Content => Boolean(content));

      return getStarToggleActionLabel(targetContents, t);
    },
    [contentById, t],
  );

  const toggleStarCore = useCallback(
    async (contentId: ContentId, contentIds?: ContentId[]) => {
      const targetContentIds = orderStarToggleTargetContentIds(
        contentIds?.length ?
          [...contentIds]
        : resolveStarToggleTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
        orderedVisibleContentIdsRef.current,
      );

      if (targetContentIds.some((id) => updatingStarIdsRef.current.has(id))) {
        return;
      }

      const nextUpdating = new Set(updatingStarIdsRef.current);
      targetContentIds.forEach((id) => nextUpdating.add(id));
      updatingStarIdsRef.current = nextUpdating;
      setUpdatingStarIds(nextUpdating);

      const currentContents = useContentDataStore.getState().contents;
      const currentContentById = new Map(currentContents.map((content) => [content.id, content]));
      const targetContents = targetContentIds
        .map((id) => currentContentById.get(id))
        .filter((content): content is Content => Boolean(content));

      const targetContentsForUpdate = orderStarToggleUpdates ? orderStarToggleUpdates(targetContents) : targetContents;

      if (targetContents.length === 0) {
        const next = new Set(updatingStarIdsRef.current);
        targetContentIds.forEach((id) => next.delete(id));
        updatingStarIdsRef.current = next;
        setUpdatingStarIds(next);
        return;
      }

      try {
        const updatedContentIds = new Set<ContentId>();

        for (const targetContent of targetContentsForUpdate) {
          const updated = await setContentStarred(targetContent.id, !targetContent.is_starred);
          const latestContents = useContentDataStore.getState().contents;
          useContentDataStore.getState().setContents(
            latestContents.map((content) => {
              if (content.id !== updated.id) return content;
              const observedMove =
                content.library_id === targetContent.library_id && updated.library_id !== targetContent.library_id;
              return {
                ...content,
                ...(observedMove ?
                  { library_id: updated.library_id, position: updated.position, created_at: updated.created_at }
                : {}),
                is_starred: updated.is_starred,
                updated_at: updated.updated_at,
              };
            }),
          );
          updatedContentIds.add(updated.id);
        }

        const preReorderContents = useContentDataStore.getState().contents;
        const updatedContents = preReorderContents.filter((content) => updatedContentIds.has(content.id));
        const nextContents = repositionContentsAfterStarToggles(
          preReorderContents,
          updatedContents,
          targetContents.map((content) => content.id),
        );
        const affectedLibraryIds = [...new Set(updatedContents.map((content) => content.library_id))];
        const changedPositionsByLibrary = new Map<LibraryId, Array<{ id: ContentId; position: number }>>();

        for (const affectedLibraryId of affectedLibraryIds) {
          const currentLibraryContents = preReorderContents.filter((item) => item.library_id === affectedLibraryId);
          const currentPositionById = new Map(currentLibraryContents.map((item) => [item.id, item.position]));
          const nextLibraryContents = nextContents.filter((item) => item.library_id === affectedLibraryId);
          const changedPositions = nextLibraryContents
            .filter((item) => currentPositionById.get(item.id) !== item.position)
            .map((item) => ({ id: item.id, position: item.position }));

          if (changedPositions.length > 0) {
            changedPositionsByLibrary.set(affectedLibraryId, changedPositions);
          }
        }

        useContentDataStore.getState().setContents(nextContents);
        playSound("/sounds/success-3.mp3");

        if (changedPositionsByLibrary.size > 0) {
          const libraryUpdates = [...changedPositionsByLibrary.entries()];
          const results = await Promise.allSettled(
            libraryUpdates.map(async ([libraryId, positions]) => persistPositions(libraryId, positions)),
          );
          const failedLibraryIds = new Set<LibraryId>();
          results.forEach((result, index) => {
            if (result.status === "rejected") {
              failedLibraryIds.add(libraryUpdates[index][0]);
              console.error(`Failed to persist ${scope} star reorder:`, result.reason);
            }
          });

          if (failedLibraryIds.size > 0) {
            useContentDataStore.getState().setContents(
              rollbackOptimisticPositions(
                useContentDataStore.getState().contents,
                preReorderContents.filter((content) => failedLibraryIds.has(content.library_id)),
                nextContents.filter((content) => failedLibraryIds.has(content.library_id)),
              ),
            );
          }
        }
      } catch (error) {
        console.error(`Failed to toggle star from ${scope}:`, error);
      } finally {
        const next = new Set(updatingStarIdsRef.current);
        targetContentIds.forEach((id) => next.delete(id));
        updatingStarIdsRef.current = next;
        setUpdatingStarIds(next);
      }
    },
    [scope, orderedSelectedContentIdsRef, orderedVisibleContentIdsRef, orderStarToggleUpdates, persistPositions],
  );

  const handleToggleStar = useCallback(
    async (contentId: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => {
      e.stopPropagation();
      return toggleStarCore(contentId, contentIds);
    },
    [toggleStarCore],
  );

  // Keyboard shortcut: Cmd/Ctrl+M toggles star on the currently selected content.
  // Follows the same custom-event pattern as Cmd/Ctrl+S (swap activate).
  const toggleStarCoreRef = useRef(toggleStarCore);
  toggleStarCoreRef.current = toggleStarCore;
  useEffect(() => {
    const handleToggleStarShortcut = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string }>).detail;
      if (detail?.source !== scope) {
        return;
      }
      const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
      if (currentSelectedContentId === null) {
        return;
      }
      const { selectedContentIds, selectionScope } = useSelectionStore.getState();
      const targetContentIds = selectionScope === scope ? selectedContentIds : [];
      void toggleStarCoreRef.current(currentSelectedContentId, targetContentIds);
    };

    window.addEventListener("content-list:toggle-star", handleToggleStarShortcut);
    return () => {
      window.removeEventListener("content-list:toggle-star", handleToggleStarShortcut);
    };
  }, [scope]);

  return { handleToggleStar, resolveStarActionLabel, updatingStarIds };
}
