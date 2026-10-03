/**
 * Unified State Actions — multi-store selection mutations.
 *
 * All cross-store state mutations are centralized here so that callers never
 * touch `.getState()` directly for selection-related mutations.
 */

import type { ContentId, LibraryId } from "../types";
import { useContentDataStore, type TransferResult } from "./useContentDataStore";
import { useSelectionStore, type SelectionScope, type SelectionStore } from "./useSelectionStore";

// ─────────────────────────────────────────────────────────────
// Read helpers
// ─────────────────────────────────────────────────────────────

/** Read the current `selectedContentId` from the single source of truth. */
export function getSelectedContentId(): ContentId | null {
  return useContentDataStore.getState().selectedContentId;
}

// ─────────────────────────────────────────────────────────────
// Write helpers — selection coordination
// ─────────────────────────────────────────────────────────────

/**
 * Clear the active content ID and the ordered selection together.
 */
export function clearContentSelection(): void {
  useContentDataStore.getState().setSelectedContentId(null);
  useContentDataStore.getState().setFocusContentId(null);
  useSelectionStore.getState().clearSelection();
}

/**
 * Select a single content item and sync the ordered selection for the given scope.
 */
export function selectSingleContent(contentId: ContentId, scope: SelectionScope): ContentId[] {
  useContentDataStore.getState().setSelectedContentId(contentId);
  return useSelectionStore.getState().selectSingle(contentId, scope);
}

/**
 * Select multiple content items, setting the last ID as the active content
 * and all IDs as the ordered selection for the given scope.
 */
export function selectMultipleContents(contentIds: ContentId[], scope: SelectionScope): void {
  if (contentIds.length === 0) return;
  useContentDataStore.getState().setSelectedContentId(contentIds[contentIds.length - 1]);
  useSelectionStore.getState().setSelectedContentIds(contentIds, scope);
}

/**
 * Toggle a single content item for plain pointer selection.
 * Multi-selection still collapses to the clicked item instead of clearing the block.
 */
export function toggleSingleContent(contentId: ContentId, scope: SelectionScope): ContentId[] {
  const activeContentId = getSelectedContentId();
  const { selectedContentIds, selectionScope } = useSelectionStore.getState();
  const isOnlySelectedInScope =
    selectionScope === scope && selectedContentIds.length === 1 && selectedContentIds[0] === contentId;
  const isLegacySingleSelection = activeContentId === contentId && selectedContentIds.length === 0;

  if (isOnlySelectedInScope || isLegacySingleSelection) {
    clearContentSelection();
    return [];
  }

  return selectSingleContent(contentId, scope);
}

/**
 * Toggle ordered selection with Ctrl and keep the active item aligned.
 */
export function toggleCtrlSelectedContent(contentId: ContentId, scope: SelectionScope): ContentId[] {
  const nextSelectedContentIds = useSelectionStore.getState().toggleWithCtrl(contentId, scope);
  const nextActiveContentId =
    nextSelectedContentIds.includes(contentId) ? contentId : (
      (nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null)
    );

  useContentDataStore.getState().setSelectedContentId(nextActiveContentId);
  return nextSelectedContentIds;
}

/**
 * Prune ordered selection against the current view contents for the given scope.
 */
export function pruneSelectedContentIds(validContentIds: ContentId[], scope: SelectionScope): ContentId[] {
  const nextSelectedContentIds = useSelectionStore.getState().pruneSelection(validContentIds, scope);
  const activeContentId = getSelectedContentId();

  // clear active id when it's no longer in the view — do NOT auto-select a fallback
  if (activeContentId !== null && !validContentIds.includes(activeContentId)) {
    useContentDataStore.getState().setSelectedContentId(null);
  }

  return nextSelectedContentIds;
}

/**
 * Select a range from the anchor (`selectedContentId`) to the target content.
 * Replaces the current ordered selection with the range.
 * If there is no anchor, behaves like `selectSingleContent`.
 */
export function selectRangeContent(
  targetContentId: ContentId,
  orderedIds: ContentId[],
  scope: SelectionScope,
): ContentId[] {
  const anchorContentId = getSelectedContentId();
  if (anchorContentId === null) {
    return selectSingleContent(targetContentId, scope);
  }
  useContentDataStore.getState().setSelectedContentId(anchorContentId);
  return useSelectionStore.getState().selectRange(anchorContentId, targetContentId, orderedIds, scope);
}

/**
 * Extend the current selection by adding a range from the anchor to the target.
 * Preserves existing selected IDs and appends the range.
 * If there is no anchor, behaves like `selectSingleContent`.
 */
export function extendRangeContent(
  targetContentId: ContentId,
  orderedIds: ContentId[],
  scope: SelectionScope,
): ContentId[] {
  const anchorContentId = getSelectedContentId();
  if (anchorContentId === null) {
    return selectSingleContent(targetContentId, scope);
  }
  useContentDataStore.getState().setSelectedContentId(anchorContentId);
  return useSelectionStore.getState().extendRange(anchorContentId, targetContentId, orderedIds, scope);
}

/**
 * Toggle select all content in the current view.
 * If all content IDs in the view are already selected, clears the selection.
 * Otherwise, selects all content in the view.
 * Sets the first content as the active (focused) content when selecting.
 */
export function selectAllContent(allContentIds: ContentId[], scope: SelectionScope): ContentId[] {
  if (allContentIds.length === 0) {
    clearContentSelection();
    return [];
  }

  const { selectedContentIds, selectionScope } = useSelectionStore.getState();
  const selectedSet = new Set(selectedContentIds);
  const allSelected =
    selectionScope === scope &&
    selectedContentIds.length === allContentIds.length &&
    allContentIds.every((id) => selectedSet.has(id));

  if (allSelected) {
    clearContentSelection();
    return [];
  }

  const firstContentId = allContentIds[0];
  useContentDataStore.getState().setSelectedContentId(firstContentId);
  useSelectionStore.getState().setSelectedContentIds(allContentIds, scope);
  return allContentIds;
}

/**
 * Set the keyboard focus content ID.
 * This is a lightweight operation that only updates `focusContentId`
 * in the content data store — no selection coordination needed.
 */
export function setContentFocusId(id: ContentId | null): void {
  useContentDataStore.getState().setFocusContentId(id);
}

/**
 * Read both `selectedContentId` and `focusContentId` in a single snapshot.
 * Useful in keyboard-navigation callbacks that need the latest values
 * without subscribing to React re-renders.
 */
export function getSelectionSnapshot(): { selectedContentId: ContentId | null; focusContentId: ContentId | null } {
  const { selectedContentId, focusContentId } = useContentDataStore.getState();
  return { selectedContentId, focusContentId };
}

export interface TransferSelectionSnapshot {
  selection: SelectionStore;
  selectedContentId: ContentId | null;
  focusContentId: ContentId | null;
}

export function captureTransferSelection(): TransferSelectionSnapshot {
  return { selection: useSelectionStore.getState(), ...getSelectionSnapshot() };
}

function removeMatchingContentSelection(shouldRemove: (id: ContentId) => boolean): void {
  const selection = useSelectionStore.getState();
  const remainingIds = selection.selectedContentIds.filter((id) => !shouldRemove(id));
  if (remainingIds.length !== selection.selectedContentIds.length) {
    selection.setSelectedContentIds(remainingIds, remainingIds.length === 0 ? null : selection.selectionScope);
  }

  const contentState = useContentDataStore.getState();
  if (contentState.selectedContentId !== null && shouldRemove(contentState.selectedContentId)) {
    contentState.setSelectedContentId(null);
  }
  if (contentState.focusContentId !== null && shouldRemove(contentState.focusContentId)) {
    contentState.setFocusContentId(null);
  }
}

/** Remove transferred IDs only when the user has kept the selection that started the transfer. */
export function reconcileTransferredSelection(
  start: TransferSelectionSnapshot,
  movedContentIds: readonly ContentId[],
  validContentIds: readonly ContentId[],
): void {
  const contentState = useContentDataStore.getState();
  const selectionUnchanged =
    useSelectionStore.getState() === start.selection &&
    contentState.selectedContentId === start.selectedContentId &&
    contentState.focusContentId === start.focusContentId;
  const movedIds = new Set(movedContentIds);
  const validIds = new Set(validContentIds);
  removeMatchingContentSelection((id) => !validIds.has(id) || (selectionUnchanged && movedIds.has(id)));
}

/** Prune confirmed deletions from the current selection, including selections made during the request. */
export function removeDeletedContentSelection(deletedContentIds: readonly ContentId[]): void {
  const deletedIds = new Set(deletedContentIds);
  removeMatchingContentSelection((id) => deletedIds.has(id));
}

/** Coordinate committed transfer contents with the selection that started the request. */
export async function transferContentsToLibrary(
  contentIds: ContentId[],
  toLibraryId: LibraryId,
): Promise<TransferResult> {
  if (contentIds.length === 0) return { ok: true };

  const selection = captureTransferSelection();
  const result = await useContentDataStore.getState().transferContentsToLibrary(contentIds, toLibraryId);
  if (result.ok === false) return result;

  reconcileTransferredSelection(
    selection,
    result.movedContentIds,
    useContentDataStore.getState().contents.map((content) => content.id),
  );
  return { ok: true };
}
