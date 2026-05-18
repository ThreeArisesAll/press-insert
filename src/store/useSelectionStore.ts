import { create } from "zustand";

export type SelectionScope = "content-list" | "search-results";

interface SelectionState {
  selectedContentIds: number[];
  selectionScope: SelectionScope | null;
  selectSingle: (id: number, scope: SelectionScope) => number[];
  toggleWithCtrl: (id: number, scope: SelectionScope) => number[];
  clearSelection: () => void;
  pruneSelection: (validIds: number[], scope: SelectionScope) => number[];
  isSelected: (id: number, scope?: SelectionScope) => boolean;
}

export const useSelectionStore = create<SelectionState>((set, get) => ({
  selectedContentIds: [],
  selectionScope: null,

  selectSingle: (id, scope) => {
    const nextSelectedContentIds = [id];
    set({
      selectedContentIds: nextSelectedContentIds,
      selectionScope: scope,
    });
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
    set({
      selectedContentIds: [],
      selectionScope: null,
    });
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
}));
