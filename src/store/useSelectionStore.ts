import { create } from "zustand";
import type { ContentId } from "../types";

export type SelectionScope = "content-list" | "search-results";

/**
 * Compute the range of IDs between anchorId and targetId in the ordered list.
 * Returns the IDs in list order (from the earlier index to the later index).
 */
function computeIdRange(orderedIds: ContentId[], anchorId: ContentId, targetId: ContentId): ContentId[] {
  const anchorIndex = orderedIds.indexOf(anchorId);
  const targetIndex = orderedIds.indexOf(targetId);
  if (anchorIndex === -1 || targetIndex === -1) {
    return [targetId];
  }
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  return orderedIds.slice(start, end + 1);
}

/**
 * Remove duplicate IDs while preserving order.
 */
function uniqueIds(ids: ContentId[]): ContentId[] {
  return [...new Set(ids)];
}

export interface SelectionStore {
  /** Ordered list of the currently selected content IDs */
  selectedContentIds: ContentId[];

  /** The scope that established the current selection */
  selectionScope: SelectionScope | null;

  /** Select a single content, replacing any existing selection. */
  selectSingle: (contentId: ContentId, scope: SelectionScope) => ContentId[];

  /** Toggle a single content in the ordered selection (Ctrl+click behavior). */
  toggleWithCtrl: (contentId: ContentId, scope: SelectionScope) => ContentId[];

  /** Clear selection */
  clearSelection: () => void;

  /**
   * Select a range of content IDs from anchorId to targetId in the given ordered list.
   * Also handles tracking last target for Shift+click extension.
   */
  selectRange: (
    anchorId: ContentId,
    targetId: ContentId,
    orderedIds: ContentId[],
    scope: SelectionScope,
  ) => ContentId[];

  /**
   * Extend the existing selection by adding a range from the last target to the new target.
   */
  extendRange: (
    anchorId: ContentId,
    targetId: ContentId,
    orderedIds: ContentId[],
    scope: SelectionScope,
  ) => ContentId[];

  /** Check if a content ID is currently selected, with optional scope check. */
  isSelected: (contentId: ContentId, scope?: SelectionScope) => boolean;

  /** Select all given content IDs for the specified scope. */
  selectAll: (ids: ContentId[], scope: SelectionScope) => ContentId[];

  /** Prune selected IDs that are no longer in the visible list for the given scope. */
  pruneSelection: (visibleIds: ContentId[], scope: SelectionScope) => ContentId[];

  /** Get the current selected content IDs. */
  getSelectedContentIds: () => ContentId[];

  /** Set selected content IDs for a scope (without clear/range logic). */
  setSelectedContentIds: (ids: ContentId[], scope: SelectionScope | null) => void;
}

export const useSelectionStore = create<SelectionStore>()((set, get) => ({
  selectedContentIds: [],
  selectionScope: null,

  selectSingle: (contentId, scope) => {
    set({ selectedContentIds: [contentId], selectionScope: scope });
    return [contentId];
  },

  toggleWithCtrl: (contentId, scope) => {
    const { selectedContentIds, selectionScope } = get();
    const nextSelectedContentIds =
      selectionScope === scope ?
        selectedContentIds.includes(contentId) ?
          selectedContentIds.filter((selectedId) => selectedId !== contentId)
        : [...selectedContentIds, contentId]
      : [contentId];
    set({
      selectedContentIds: nextSelectedContentIds,
      selectionScope: nextSelectedContentIds.length === 0 ? null : scope,
    });
    return nextSelectedContentIds;
  },

  clearSelection: () => {
    set({ selectedContentIds: [], selectionScope: null });
  },

  selectRange: (anchorId, targetId, orderedIds, scope) => {
    const range = computeIdRange(orderedIds, anchorId, targetId);
    set({ selectedContentIds: range, selectionScope: scope });
    return range;
  },

  extendRange: (anchorId, targetId, orderedIds, scope) => {
    const { selectedContentIds, selectionScope } = get();
    const range = computeIdRange(orderedIds, anchorId, targetId);
    const merged = selectionScope === scope ? uniqueIds([...selectedContentIds, ...range]) : range;
    set({ selectedContentIds: merged, selectionScope: scope });
    return merged;
  },

  isSelected: (contentId, scope) => {
    const { selectedContentIds, selectionScope } = get();
    if (scope !== undefined && selectionScope !== scope) {
      return false;
    }
    return selectedContentIds.includes(contentId);
  },

  selectAll: (ids, scope) => {
    set({ selectedContentIds: ids, selectionScope: scope });
    return ids;
  },

  pruneSelection: (visibleIds, scope) => {
    const { selectedContentIds, selectionScope } = get();
    if (selectionScope !== scope) {
      return selectedContentIds;
    }
    const visibleSet = new Set(visibleIds);
    const pruned = selectedContentIds.filter((id) => visibleSet.has(id));
    set({ selectedContentIds: pruned });
    return pruned;
  },

  getSelectedContentIds: () => {
    const { selectedContentIds } = get();
    return selectedContentIds;
  },

  setSelectedContentIds: (ids, scope) => {
    set({ selectedContentIds: ids, selectionScope: scope });
  },
}));
