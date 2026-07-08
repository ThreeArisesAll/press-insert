import { useCallback, useState } from "react";
import { setContentStarred, getContentsBulk } from "../../api";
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
          const refreshed = await getContentsBulk(libraryIds);
          useContentDataStore
            .getState()
            .setContents(mergeRefreshedLibrariesContents(useContentDataStore.getState().contents, refreshed));
          return true;
        } catch (refreshError) {
          console.error(`Failed to recover libraries after ${scope} star reorder failure:`, refreshError);
          return false;
        }
      };

      try {
        const updatedContents: Content[] = [];

        for (const targetContent of targetContentsForUpdate) {
          const updated = await setContentStarred(targetContent.id, !targetContent.is_starred);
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
            // ponytail: fan-out is trivial — both callers had identical Promise.all wrappers.
            await Promise.all(
              [...changedPositionsByLibrary.entries()].map(([libId, positions]) => persistPositions(libId, positions)),
            );
          } catch (positionError) {
            console.error(`Failed to persist ${scope} star reorder:`, positionError);
            const recovered = await refreshAffectedLibraries(affectedLibraryIds);
            if (!recovered) {
              useContentDataStore.getState().setContents(currentContents);
            }
          }
        }
      } catch (error) {
        // ponytail: refresh all *target* libraries, not just succeeded ones —
        // the invoke loop fails partway so we can't know which wrote; over-refresh is safe.
        const targetLibraryIds = [...new Set(targetContents.map((content) => content.library_id))];
        const recovered = await refreshAffectedLibraries(targetLibraryIds);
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
    [scope, orderedSelectedContentIdsRef, orderedVisibleContentIdsRef, orderStarToggleUpdates, persistPositions],
  );

  return { handleToggleStar, resolveStarActionLabel, updatingStarIds };
}
