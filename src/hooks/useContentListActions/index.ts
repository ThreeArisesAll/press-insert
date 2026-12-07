import { useCallback } from "react";
import { clearContentSelection, pruneSelectedContentIds as pruneSelectionInStores } from "../../store/stateActions";
import { useStarActions } from "./useStarActions";
import { useSwapActions } from "./useSwapActions";
import { useKeyboardNavigation } from "./useKeyboardNavigation";
import { useMiddleClickInsert } from "./useMiddleClickInsert";
import type { ContentListActionsConfig, ContentListActionsReturn } from "./types";

export type { ContentListActionsConfig, ContentListActionsReturn } from "./types";

export function useContentListActions(config: ContentListActionsConfig): ContentListActionsReturn {
  const {
    scope,
    contents,
    contentById,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    orderedVisibleContentIdsRef,
    inputMode,
    orderStarToggleUpdates,
    resolveSwapSourceLibraryId,
    persistPositions,
    navigateSelection,
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
    columns = 1,
    blurOnBackgroundClick = false,
    filterInteractiveMiddleClick = false,
  } = config;

  const { handleToggleStar, resolveStarActionLabel, updatingStarIds } = useStarActions({
    scope,
    contentById,
    orderedSelectedContentIdsRef,
    orderedVisibleContentIdsRef,
    orderStarToggleUpdates,
    persistPositions,
  });

  const {
    handleSwapActivate,
    handleSwapExecute,
    handleDragDropReorder,
    swapSourceContentIds,
    setSwapSourceContentIds,
  } = useSwapActions({ scope, contentById, orderedSelectedContentIds, resolveSwapSourceLibraryId, persistPositions });

  useKeyboardNavigation({
    contents,
    scope,
    swapSourceContentIds,
    setSwapSourceContentIds,
    navigateSelection,
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
    columns,
  });

  const { handleMiddleClickInsert } = useMiddleClickInsert({
    scope,
    contentById,
    inputMode,
    orderedSelectedContentIds,
    filterInteractiveMiddleClick,
  });

  const pruneSelectedContentIds = useCallback(() => {
    pruneSelectionInStores(
      contents.map((c) => c.id),
      scope,
    );
  }, [scope, contents]);

  const handleListBackgroundMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (!e.currentTarget.contains(target)) return;
      if (target.closest('[data-content-id], [data-content-context-menu="true"]')) return;

      clearContentSelection();
      if (blurOnBackgroundClick && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    },
    [blurOnBackgroundClick],
  );

  return {
    handleToggleStar,
    resolveStarActionLabel,
    swapSourceContentIds,
    setSwapSourceContentIds,
    updatingStarIds,
    handleSwapActivate,
    handleSwapExecute,
    handleDragDropReorder,
    handleListBackgroundMouseDown,
    handleMiddleClickInsert,
    pruneSelectedContentIds,
  };
}
