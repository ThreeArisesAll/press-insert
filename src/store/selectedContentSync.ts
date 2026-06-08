import type { ContentId } from "../types";
import { useContentDataStore } from "./useContentDataStore";
import { useSelectionStore, type SelectionScope } from "./useSelectionStore";
import { useSelectionSyncStore } from "./useSelectionSyncStore";

/**
 * Reactive sync: subscribe to selectedContentId changes in useContentDataStore
 * and keep useSelectionStore in sync. When selectedContentId is set to a value
 * that is NOT in the current ordered selection, the ordered selection is cleared
 * (unless it was an intentional multi-select operation coordinated through the
 * imperative helpers below).
 *
 * Uses a plain subscribe (no subscribeWithSelector middleware needed) by
 * tracking the previous selectedContentId in useSelectionSyncStore.
 */
useContentDataStore.subscribe((state) => {
  const syncState = useSelectionSyncStore.getState();
  const selectedContentId = state.selectedContentId;
  if (selectedContentId === syncState.prevSelectedContentId) return;
  const previousSelectedContentId = syncState.prevSelectedContentId;
  syncState.setPrevSelectedContentId(selectedContentId);

  if (syncState.suppressReactiveClear) return;

  const { selectedContentIds } = useSelectionStore.getState();
  if (selectedContentIds.length === 0) return;

  // If the new selectedContentId is not in the ordered selection, clear it.
  if (selectedContentId !== null && !selectedContentIds.includes(selectedContentId)) {
    useSelectionStore.getState().clearSelection();
  }

  // If selectedContentId was set to null (e.g. delete), and the previous value
  // was in the ordered selection, clear the ordered selection as well.
  if (selectedContentId === null && previousSelectedContentId !== null) {
    useSelectionStore.getState().clearSelection();
  }
});

interface SetSelectedContentOptions {
  preserveOrderedSelection?: boolean;
}

/**
 * Read selected content ID from the single source of truth store.
 */
export function getSelectedContentIdFromStore(): ContentId | null {
  return useContentDataStore.getState().selectedContentId;
}

/**
 * Set selected content ID on the single source of truth store.
 * Uses a no-op guard to avoid redundant store writes.
 */
export function setSelectedContentIdInStores(id: ContentId | null, options: SetSelectedContentOptions = {}): void {
  if (!options.preserveOrderedSelection) {
    useSelectionStore.getState().clearSelection();
  }

  const store = useContentDataStore.getState();
  if (store.selectedContentId === id) {
    return;
  }

  // Suppress reactive sync when the caller explicitly wants to preserve ordered selection,
  // since the reactive listener would otherwise clear it.
  const syncStore = useSelectionSyncStore.getState();
  if (options.preserveOrderedSelection) {
    syncStore.setSuppressReactiveClear(true);
  }
  store.setSelectedContentId(id);
  if (options.preserveOrderedSelection) {
    syncStore.setSuppressReactiveClear(false);
  }
}

/**
 * Clear selected content ID from the single source of truth store.
 */
export function clearSelectedContentIdInStores(): void {
  setSelectedContentIdInStores(null);
}

/**
 * Clear active and ordered content selection together.
 */
export function clearContentSelectionInStores(): void {
  setSelectedContentIdInStores(null);
}

/**
 * Select a single content item and sync ordered selection for the given scope.
 */
export function selectSingleContentInStores(contentId: ContentId, scope: SelectionScope): ContentId[] {
  setSelectedContentIdInStores(contentId, { preserveOrderedSelection: true });
  return useSelectionStore.getState().selectSingle(contentId, scope);
}

/**
 * Toggle a single content item for plain pointer selection.
 * Multi-selection still collapses to the clicked item instead of clearing the block.
 */
export function toggleSingleContentInStores(contentId: ContentId, scope: SelectionScope): ContentId[] {
  const activeContentId = getSelectedContentIdFromStore();
  const { selectedContentIds, selectionScope } = useSelectionStore.getState();
  const isOnlySelectedInScope =
    selectionScope === scope && selectedContentIds.length === 1 && selectedContentIds[0] === contentId;
  const isLegacySingleSelection = activeContentId === contentId && selectedContentIds.length === 0;

  if (isOnlySelectedInScope || isLegacySingleSelection) {
    clearContentSelectionInStores();
    return [];
  }

  return selectSingleContentInStores(contentId, scope);
}

/**
 * Toggle ordered selection with Ctrl and keep the active item aligned.
 */
export function toggleCtrlSelectedContentInStores(contentId: ContentId, scope: SelectionScope): ContentId[] {
  const nextSelectedContentIds = useSelectionStore.getState().toggleWithCtrl(contentId, scope);
  const nextActiveContentId =
    nextSelectedContentIds.includes(contentId) ? contentId : (
      (nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null)
    );

  setSelectedContentIdInStores(nextActiveContentId, { preserveOrderedSelection: true });
  return nextSelectedContentIds;
}

/**
 * Prune ordered selection against the current view contents for the given scope.
 */
export function pruneSelectedContentIdsInStores(validContentIds: ContentId[], scope: SelectionScope): ContentId[] {
  const nextSelectedContentIds = useSelectionStore.getState().pruneSelection(validContentIds, scope);
  const activeContentId = getSelectedContentIdFromStore();

  if (activeContentId !== null && !nextSelectedContentIds.includes(activeContentId)) {
    setSelectedContentIdInStores(nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null, {
      preserveOrderedSelection: true,
    });
  }

  return nextSelectedContentIds;
}

/**
 * Toggle selected content ID.
 * Returns the next selected ID after toggling.
 */
export function toggleSelectedContentIdInStores(contentId: ContentId): ContentId | null {
  const currentSelectedContentId = getSelectedContentIdFromStore();
  const nextSelectedContentId = currentSelectedContentId === contentId ? null : contentId;

  setSelectedContentIdInStores(nextSelectedContentId);
  return nextSelectedContentId;
}

/**
 * Select a range from the anchor (useAppStore.selectedContentId) to the target content.
 * Replaces the current ordered selection with the range.
 * If there is no anchor, behaves like selectSingle.
 */
export function selectRangeContentInStores(
  targetContentId: ContentId,
  orderedIds: ContentId[],
  scope: SelectionScope,
): ContentId[] {
  const anchorContentId = getSelectedContentIdFromStore();
  if (anchorContentId === null) {
    return selectSingleContentInStores(targetContentId, scope);
  }
  setSelectedContentIdInStores(anchorContentId, { preserveOrderedSelection: true });
  return useSelectionStore.getState().selectRange(anchorContentId, targetContentId, orderedIds, scope);
}

/**
 * Extend the current selection by adding a range from the anchor to the target.
 * Preserves existing selected IDs and appends the range.
 * If there is no anchor, behaves like selectSingle.
 */
export function extendRangeContentInStores(
  targetContentId: ContentId,
  orderedIds: ContentId[],
  scope: SelectionScope,
): ContentId[] {
  const anchorContentId = getSelectedContentIdFromStore();
  if (anchorContentId === null) {
    return selectSingleContentInStores(targetContentId, scope);
  }
  setSelectedContentIdInStores(anchorContentId, { preserveOrderedSelection: true });
  return useSelectionStore.getState().extendRange(anchorContentId, targetContentId, orderedIds, scope);
}

/**
 * Toggle select all content in the current view.
 * If all content IDs in the view are already selected, clears the selection.
 * Otherwise, selects all content in the view.
 * Sets the first content as the active (focused) content when selecting.
 */
export function selectAllContentInStores(allContentIds: ContentId[], scope: SelectionScope): ContentId[] {
  if (allContentIds.length === 0) {
    clearContentSelectionInStores();
    return [];
  }

  const { selectedContentIds, selectionScope } = useSelectionStore.getState();
  const selectedSet = new Set(selectedContentIds);
  const allSelected =
    selectionScope === scope &&
    selectedContentIds.length === allContentIds.length &&
    allContentIds.every((id) => selectedSet.has(id));

  if (allSelected) {
    clearContentSelectionInStores();
    return [];
  }

  const firstContentId = allContentIds[0];
  setSelectedContentIdInStores(firstContentId, { preserveOrderedSelection: true });
  useSelectionStore.getState().setSelectedContentIds(allContentIds, scope);
  return allContentIds;
}
