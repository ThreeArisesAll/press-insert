/**
 * Selection synchronization — backward-compatible re-exports.
 *
 * All imperative selection functions have been migrated to `stateActions.ts`,
 * which uses `coordinatedUpdate()` to update `useContentDataStore` and
 * `useSelectionStore` atomically, eliminating the need for the
 * `suppressReactiveClear` flag and the `useSelectionSyncStore`.
 *
 * This file keeps the old export names for backward compatibility and
 * maintains a simplified reactive subscription as a safety net for cases
 * where `selectedContentId` changes without going through `stateActions`
 * (e.g. `setContents` auto-resolving the ID after content deletion).
 *
 * New code should import directly from `stateActions` instead.
 */

import type { ContentId } from "../types";
import { useContentDataStore } from "./useContentDataStore";
import { useSelectionStore } from "./useSelectionStore";
import { isInsideCoordinatedUpdate, setSelectedContentId } from "./stateActions";

// Re-export everything from stateActions under the old names
export {
  getSelectedContentId as getSelectedContentIdFromStore,
  setSelectedContentId as setSelectedContentIdInStores,
  clearContentSelection as clearContentSelectionInStores,
  selectSingleContent as selectSingleContentInStores,
  toggleSingleContent as toggleSingleContentInStores,
  toggleCtrlSelectedContent as toggleCtrlSelectedContentInStores,
  pruneSelectedContentIds as pruneSelectedContentIdsInStores,
  toggleSelectedContentId as toggleSelectedContentIdInStores,
  selectRangeContent as selectRangeContentInStores,
  extendRangeContent as extendRangeContentInStores,
  selectAllContent as selectAllContentInStores,
} from "./stateActions";

// Also re-export the new names for consumers that want to use them directly
export { coordinatedUpdate, setContentFocusId, getSelectionSnapshot } from "./stateActions";

/**
 * Clear selected content ID from the single source of truth store.
 */
export function clearSelectedContentIdInStores(): void {
  setSelectedContentId(null);
}

// ─────────────────────────────────────────────────────────────
// Reactive safety-net subscription
// ─────────────────────────────────────────────────────────────
// This subscription is a safety net that clears the ordered selection
// when `selectedContentId` changes outside a `coordinatedUpdate` scope.
// In normal operation, all selection mutations go through `stateActions`
// which uses `coordinatedUpdate`, so this subscription is a no-op.
// It only fires for edge cases like `setContents` auto-resolving
// selectedContentId after content deletion.

let prevSelectedContentId: ContentId | null = useContentDataStore.getState().selectedContentId;

useContentDataStore.subscribe((state) => {
  const selectedContentId = state.selectedContentId;
  if (selectedContentId === prevSelectedContentId) return;
  const previousSelectedContentId = prevSelectedContentId;
  prevSelectedContentId = selectedContentId;

  // Skip during coordinated updates — stateActions handles coordination
  if (isInsideCoordinatedUpdate()) return;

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
