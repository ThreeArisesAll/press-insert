/**
 * ## useStarActions
 *
 * Manages star (favorite) toggle with optimistic updates and position
 * recalculation.
 *
 * When the user toggles a star on one or more content items:
 * 1. Resolves the target content IDs (selected items or single-clicked item).
 * 2. Orders them by their current visible position.
 * 3. Optimistically flips `is_starred` and recalculates positions for all
 *    affected items in each library.
 * 4. Persists the changes to the backend.
 * 5. On failure, refreshes the affected libraries to restore consistent state.
 *
 * Tracks which IDs are currently being updated (`updatingStarIds`) so the UI
 * can show a pending state.
 *
 * @param input - {@link UseStarActionsInput}
 * @returns {@link UseStarActionsReturn}
 */
import { useCallback, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { Content, ContentId, LibraryId } from "../../types";
import { useContentDataStore } from "../../store/useContentDataStore";
import { playSound } from "../../utils/sound";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import {
  getStarToggleActionLabel,
  orderStarToggleTargetContentIds,
  repositionContentsAfterStarToggles,
  resolveStarToggleTargetContentIds,
} from "../../utils/starToggle";

export interface UseStarActionsInput {
  scope: "content-list" | "search-results";
  contentById: Map<number, Content>;
  orderedSelectedContentIdsRef: React.RefObject<ContentId[]>;
  orderedVisibleContentIdsRef: React.RefObject<ContentId[]>;
  orderStarToggleUpdates?: (contents: Content[]) => Content[];
  persistPositionsByLibrary: (changes: Map<number, Array<{ id: number; position: number }>>) => Promise<void>;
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
    persistPositionsByLibrary,
  } = input;
  const { t } = useI18n();
  const [updatingStarIds, setUpdatingStarIds] = useState<Set<ContentId>>(new Set());

  const resolveStarActionLabel = useCallback(
    (contentIds: number[]) => {
      const targetContents = contentIds
        .map((id) => contentById.get(id))
        .filter((content): content is Content => Boolean(content));

      return getStarToggleActionLabel(targetContents, t);
    },
    [contentById, t],
  );

  const handleToggleStar = useCallback(
    async (contentId: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => {
      e.stopPropagation();

      const targetContentIds = orderStarToggleTargetContentIds(
        contentIds?.length ?
          [...contentIds]
        : resolveStarToggleTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
        orderedVisibleContentIdsRef.current,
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

      const currentContents = useContentDataStore.getState().contents;
      const currentContentById = new Map(currentContents.map((content) => [content.id, content]));
      const targetContents = targetContentIds
        .map((id) => currentContentById.get(id))
        .filter((content): content is Content => Boolean(content));

      // Apply search-specific ordering if provided
      const targetContentsForUpdate = orderStarToggleUpdates ? orderStarToggleUpdates(targetContents) : targetContents;

      if (targetContents.length === 0) {
        setUpdatingStarIds((previous) => {
          const next = new Set(previous);
          targetContentIds.forEach((id) => next.delete(id));
          return next;
        });
        return;
      }

      const refreshAffectedLibraries = async (libraryIds: LibraryId[]) => {
        if (libraryIds.length === 0) {
          return false;
        }

        try {
          let refreshedAppContents = useContentDataStore.getState().contents;
          for (const affectedLibraryId of libraryIds) {
            const { getContents } = await import("../../api");
            const refreshedContents = await getContents(affectedLibraryId);
            refreshedAppContents = mergeRefreshedLibrariesContents(refreshedAppContents, refreshedContents);
          }
          useContentDataStore.getState().setContents(refreshedAppContents);
          return true;
        } catch (refreshError) {
          console.error(`Failed to recover libraries after ${scope} star reorder failure:`, refreshError);
          return false;
        }
      };

      try {
        const updatedContents: Content[] = [];

        for (const targetContent of targetContentsForUpdate) {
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
        const changedPositionsByLibrary = new Map<LibraryId, Array<{ id: ContentId; position: number }>>();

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

        useContentDataStore.getState().setContents(nextContents);
        playSound("/sounds/success-3.mp3");

        if (changedPositionsByLibrary.size > 0) {
          try {
            await persistPositionsByLibrary(changedPositionsByLibrary);
          } catch (positionError) {
            console.error(`Failed to persist ${scope} star reorder:`, positionError);
            const recovered = await refreshAffectedLibraries(affectedLibraryIds);
            if (!recovered) {
              useContentDataStore.getState().setContents(currentContents);
            }
          }
        }
      } catch (error) {
        const successfulLibraryIds = [...new Set(targetContents.map((content) => content.library_id))];
        const recovered = await refreshAffectedLibraries(successfulLibraryIds);
        if (!recovered) {
          useContentDataStore.getState().setContents(currentContents);
        }
        console.error(`Failed to toggle star from ${scope}:`, error);
      } finally {
        setUpdatingStarIds((previous) => {
          const next = new Set(previous);
          targetContentIds.forEach((id) => next.delete(id));
          return next;
        });
      }
    },
    [
      scope,
      orderedSelectedContentIdsRef,
      orderedVisibleContentIdsRef,
      orderStarToggleUpdates,
      persistPositionsByLibrary,
    ],
  );

  return { handleToggleStar, resolveStarActionLabel, updatingStarIds };
}
