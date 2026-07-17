import { useCallback, useEffect, useRef, useState } from "react";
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
