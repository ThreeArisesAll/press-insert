import { useAppStore } from './useAppStore';

/**
 * Read selected content ID from the single source of truth store.
 */
export function getSelectedContentIdFromStore(): number | null {
  return useAppStore.getState().selectedContentId;
}

/**
 * Set selected content ID on the single source of truth store.
 * Uses a no-op guard to avoid redundant store writes.
 */
export function setSelectedContentIdInStores(id: number | null): void {
  const store = useAppStore.getState();
  if (store.selectedContentId === id) {
    return;
  }

  store.setSelectedContentId(id);
}

/**
 * Clear selected content ID from the single source of truth store.
 */
export function clearSelectedContentIdInStores(): void {
  setSelectedContentIdInStores(null);
}

/**
 * Toggle selected content ID.
 * Returns the next selected ID after toggling.
 */
export function toggleSelectedContentIdInStores(contentId: number): number | null {
  const currentSelectedContentId = getSelectedContentIdFromStore();
  const nextSelectedContentId = currentSelectedContentId === contentId ? null : contentId;

  setSelectedContentIdInStores(nextSelectedContentId);
  return nextSelectedContentId;
}
