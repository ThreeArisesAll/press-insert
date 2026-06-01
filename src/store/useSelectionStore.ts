import { create } from 'zustand';

export type SelectionScope = 'content-list' | 'search-results';

/**
 * Compute the range of IDs between anchorId and targetId in the ordered list.
 * Returns the IDs in list order (from the earlier index to the later index).
 */
function computeIdRange(orderedIds: number[], anchorId: number, targetId: number): number[] {
  const anchorIndex = orderedIds.indexOf(anchorId);
  const targetIndex = orderedIds.indexOf(targetId);
  if (anchorIndex === -1 || targetIndex === -1) {
    return [targetId];
  }
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  return orderedIds.slice(start, end + 1);
}

interface SelectionState {
  selectedContentIds: number[];
  selectionScope: SelectionScope | null;
  selectSingle: (id: number, scope: SelectionScope) => number[];
  toggleWithCtrl: (id: number, scope: SelectionScope) => number[];
  clearSelection: () => void;
  pruneSelection: (validIds: number[], scope: SelectionScope) => number[];
  isSelected: (id: number, scope?: SelectionScope) => boolean;
  /** Select a range from anchor to target, replacing current selection. */
  selectRange: (
    anchorId: number,
    targetId: number,
    orderedIds: number[],
    scope: SelectionScope
  ) => number[];
  /** Extend selection by adding a range from anchor to target, keeping existing selection. */
  extendRange: (
    anchorId: number,
    targetId: number,
    orderedIds: number[],
    scope: SelectionScope
  ) => number[];
  /** Select all content IDs, replacing current selection. */
  selectAll: (allIds: number[], scope: SelectionScope) => number[];
}

export const useSelectionStore = create<SelectionState>((set, get) => ({
  selectedContentIds: [],
  selectionScope: null,

  selectSingle: (id, scope) => {
    const nextSelectedContentIds = [id];
    set({ selectedContentIds: nextSelectedContentIds, selectionScope: scope });
    return nextSelectedContentIds;
  },

  toggleWithCtrl: (id, scope) => {
    const { selectedContentIds, selectionScope } = get();
    const nextSelectedContentIds =
      selectionScope !== scope
        ? [id]
        : selectedContentIds.includes(id)
          ? selectedContentIds.filter((selectedId) => selectedId !== id)
          : [...selectedContentIds, id];

    set({
      selectedContentIds: nextSelectedContentIds,
      selectionScope: nextSelectedContentIds.length > 0 ? scope : null,
    });

    return nextSelectedContentIds;
  },

  clearSelection: () => {
    set({ selectedContentIds: [], selectionScope: null });
  },

  pruneSelection: (validIds, scope) => {
    const { selectedContentIds, selectionScope } = get();
    if (selectionScope !== scope) {
      return selectedContentIds;
    }

    const validIdSet = new Set(validIds);
    const nextSelectedContentIds = selectedContentIds.filter((id) => validIdSet.has(id));

    if (
      nextSelectedContentIds.length === selectedContentIds.length &&
      nextSelectedContentIds.every((id, index) => id === selectedContentIds[index])
    ) {
      return nextSelectedContentIds;
    }

    set((state) => {
      if (state.selectionScope !== scope) {
        return state;
      }

      return {
        selectedContentIds: nextSelectedContentIds,
        selectionScope: nextSelectedContentIds.length > 0 ? scope : null,
      };
    });

    return nextSelectedContentIds;
  },

  isSelected: (id, scope) => {
    const state = get();
    if (scope && state.selectionScope !== scope) {
      return false;
    }

    return state.selectedContentIds.includes(id);
  },

  selectRange: (anchorId, targetId, orderedIds, scope) => {
    const rangeIds = computeIdRange(orderedIds, anchorId, targetId);
    set({ selectedContentIds: rangeIds, selectionScope: scope });
    return rangeIds;
  },

  extendRange: (anchorId, targetId, orderedIds, scope) => {
    const { selectedContentIds, selectionScope } = get();
    const rangeIds = computeIdRange(orderedIds, anchorId, targetId);
    // If scope changed, just use the range (same as selectRange)
    if (selectionScope !== scope) {
      set({ selectedContentIds: rangeIds, selectionScope: scope });
      return rangeIds;
    }
    // Merge range into existing selection preserving order and uniqueness
    const existingSet = new Set(selectedContentIds);
    const mergedIds = [...selectedContentIds];
    for (const id of rangeIds) {
      if (!existingSet.has(id)) {
        existingSet.add(id);
        mergedIds.push(id);
      }
    }
    set({ selectedContentIds: mergedIds, selectionScope });
    return mergedIds;
  },

  selectAll: (allIds, scope) => {
    set({ selectedContentIds: allIds, selectionScope: scope });
    return allIds;
  },
}));
