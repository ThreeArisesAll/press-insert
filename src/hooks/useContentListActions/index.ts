import { useCallback } from "react";
import { useContentUiStore } from "../../store/useContentStore";
import { clearContentSelectionInStores, pruneSelectedContentIdsInStores } from "../../store/selectedContentSync";
import { useStarActions } from "./useStarActions";
import { useSwapActions } from "./useSwapActions";
import { useKeyboardNavigation } from "./useKeyboardNavigation";
import { useMiddleClickInsert } from "./useMiddleClickInsert";
import type { ContentListActionsConfig, ContentListActionsReturn } from "./types";

export type { ContentListActionsConfig, ContentListActionsReturn, NavigationDirection } from "./types";

export function useContentListActions(config: ContentListActionsConfig): ContentListActionsReturn {
  const {
    scope,
    contents,
    contentById,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    contentByIdRef,
    orderedVisibleContentIdsRef,
    inputMode,
    inputModeRef,
    libraryId,
    orderStarToggleUpdates,
    resolveSwapSourceLibraryId,
    persistPositions,
    persistPositionsByLibrary,
    navigateSelection,
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
    blurOnBackgroundClick = false,
    filterInteractiveMiddleClick = false,
  } = config;

  // ============================================================
  // Star actions
  // ============================================================

  const { handleToggleStar, resolveStarActionLabel, updatingStarIds } = useStarActions({
    scope,
    contentById,
    orderedSelectedContentIdsRef,
    orderedVisibleContentIdsRef,
    orderStarToggleUpdates,
    persistPositionsByLibrary,
  });

  // ============================================================
  // Swap actions
  // ============================================================

  const { handleSwapActivate, handleSwapExecute, swapSourceContentIds, setSwapSourceContentIds } = useSwapActions({
    scope,
    contentById,
    libraryId,
    orderedSelectedContentIds,
    resolveSwapSourceLibraryId,
    persistPositions,
    persistPositionsByLibrary,
  });

  // ============================================================
  // Keyboard navigation
  // ============================================================

  const { handleGlobalKeyDown } = useKeyboardNavigation({
    contents,
    scope,
    swapSourceContentIds,
    setSwapSourceContentIds,
    navigateSelection,
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
  });

  // ============================================================
  // Middle click insert
  // ============================================================

  const { handleMiddleClickInsert } = useMiddleClickInsert({
    scope,
    contentById,
    contentByIdRef,
    inputMode,
    inputModeRef,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    filterInteractiveMiddleClick,
  });

  // ============================================================
  // Prune selected content IDs
  // ============================================================

  const pruneSelectedContentIds = useCallback(() => {
    pruneSelectedContentIdsInStores(
      contents.map((c) => c.id),
      scope,
    );
  }, [scope, contents]);

  // ============================================================
  // Background mouse down
  // ============================================================

  const handleListBackgroundMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (!e.currentTarget.contains(target)) return;
      if (target.closest("[data-content-id]")) return;
      if (target.closest('[data-content-context-menu="true"]')) return;

      clearContentSelectionInStores();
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
    handleListBackgroundMouseDown,
    handleMiddleClickInsert,
    handleGlobalKeyDown,
    pruneSelectedContentIds,
  };
}
