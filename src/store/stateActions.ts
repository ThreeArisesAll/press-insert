/**
 * Unified State Actions — coordinated multi-store mutations.
 *
 * All cross-store state mutations are centralized here so that:
 * - Updates to `useContentDataStore` (selectedContentId, focusContentId) and
 *   `useSelectionStore` (selectedContentIds, selectionScope) happen atomically
 *   inside `coordinatedUpdate()`, eliminating the need for the
 *   `suppressReactiveClear` flag and the `useSelectionSyncStore`.
 * - Callers never touch `.getState()` directly for selection-related mutations.
 * - The reactive subscription in `selectedContentSync.ts` is simplified to a
 *   safety net that only fires when a store is mutated outside this module.
 *
 * ## Migration note
 * This module supersedes the imperative functions that previously lived in
 * `selectedContentSync.ts`. The old file re-exports from here for backward
 * compatibility; new code should import directly from `stateActions`.
 */

import type { ContentId } from "../types";
import { useContentDataStore } from "./useContentDataStore";
import { useSelectionStore, type SelectionScope } from "./useSelectionStore";

// ─────────────────────────────────────────────────────────────
// Coordinated update guard
// ─────────────────────────────────────────────────────────────

/**
 * Whether a `coordinatedUpdate` scope is currently active.
 * The reactive subscription in `selectedContentSync.ts` checks this flag
 * to avoid clearing the ordered selection during an atomic multi-store write.
 */
let isCoordinatedUpdateActive = false;

/**
 * Execute `fn` while marking the update as coordinated.
 * The reactive subscription will skip its clear-selection logic for the
 * duration of this call, because `fn` is expected to update both
 * `selectedContentId` and `selectedContentIds` atomically.
 */
export function coordinatedUpdate<T>(fn: () => T): T {
  isCoordinatedUpdateActive = true;
  try {
    return fn();
  } finally {
    isCoordinatedUpdateActive = false;
  }
}

/**
 * Returns `true` when called inside a `coordinatedUpdate` scope.
 * Used by the reactive subscription to decide whether to skip its
 * clear-selection logic.
 */
export function isInsideCoordinatedUpdate(): boolean {
  return isCoordinatedUpdateActive;
}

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

interface SetSelectedContentOptions {
  /** If true, do NOT clear the ordered selection in `useSelectionStore`. */
  preserveOrderedSelection?: boolean;
}

/**
 * Set `selectedContentId` on the content data store and, unless
 * `preserveOrderedSelection` is requested, clear the ordered selection.
 *
 * Wrapped in `coordinatedUpdate` so the reactive subscription does not
 * interfere.
 */
export function setSelectedContentId(id: ContentId | null, options: SetSelectedContentOptions = {}): void {
  coordinatedUpdate(() => {
    if (!options.preserveOrderedSelection) {
      useSelectionStore.getState().clearSelection();
    }

    const store = useContentDataStore.getState();
    if (store.selectedContentId === id) {
      return;
    }
    store.setSelectedContentId(id);
  });
}

/**
 * Clear the active content ID and the ordered selection together.
 */
export function clearContentSelection(): void {
  coordinatedUpdate(() => {
    useContentDataStore.getState().setSelectedContentId(null);
    useSelectionStore.getState().clearSelection();
  });
}

/**
 * Select a single content item and sync the ordered selection for the given scope.
 */
export function selectSingleContent(contentId: ContentId, scope: SelectionScope): ContentId[] {
  return coordinatedUpdate(() => {
    useContentDataStore.getState().setSelectedContentId(contentId);
    return useSelectionStore.getState().selectSingle(contentId, scope);
  });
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
  return coordinatedUpdate(() => {
    const nextSelectedContentIds = useSelectionStore.getState().toggleWithCtrl(contentId, scope);
    const nextActiveContentId =
      nextSelectedContentIds.includes(contentId) ? contentId : (
        (nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null)
      );

    useContentDataStore.getState().setSelectedContentId(nextActiveContentId);
    return nextSelectedContentIds;
  });
}

/**
 * Prune ordered selection against the current view contents for the given scope.
 */
export function pruneSelectedContentIds(validContentIds: ContentId[], scope: SelectionScope): ContentId[] {
  return coordinatedUpdate(() => {
    const nextSelectedContentIds = useSelectionStore.getState().pruneSelection(validContentIds, scope);
    const activeContentId = getSelectedContentId();

    if (activeContentId !== null && !nextSelectedContentIds.includes(activeContentId)) {
      useContentDataStore
        .getState()
        .setSelectedContentId(nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null);
    }

    return nextSelectedContentIds;
  });
}

/**
 * Toggle selected content ID.
 * Returns the next selected ID after toggling.
 */
export function toggleSelectedContentId(contentId: ContentId): ContentId | null {
  const currentSelectedContentId = getSelectedContentId();
  const nextSelectedContentId = currentSelectedContentId === contentId ? null : contentId;

  setSelectedContentId(nextSelectedContentId);
  return nextSelectedContentId;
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
  return coordinatedUpdate(() => {
    useContentDataStore.getState().setSelectedContentId(anchorContentId);
    return useSelectionStore.getState().selectRange(anchorContentId, targetContentId, orderedIds, scope);
  });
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
  return coordinatedUpdate(() => {
    useContentDataStore.getState().setSelectedContentId(anchorContentId);
    return useSelectionStore.getState().extendRange(anchorContentId, targetContentId, orderedIds, scope);
  });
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

  return coordinatedUpdate(() => {
    const firstContentId = allContentIds[0];
    useContentDataStore.getState().setSelectedContentId(firstContentId);
    useSelectionStore.getState().setSelectedContentIds(allContentIds, scope);
    return allContentIds;
  });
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
