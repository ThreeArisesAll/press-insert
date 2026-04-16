import { create } from "zustand";

interface SelectionState {
  selectedContentIds: Set<number>;
  addToSelection: (id: number) => void;
  removeFromSelection: (id: number) => void;
  toggleSelection: (id: number) => void;
  clearSelection: () => void;
  isSelected: (id: number) => boolean;
}

export const useSelectionStore = create<SelectionState>((set, get) => ({
  selectedContentIds: new Set<number>(),

  addToSelection: (id: number) => {
    set((state) => {
      const next = new Set(state.selectedContentIds);
      next.add(id);
      return { selectedContentIds: next };
    });
  },

  removeFromSelection: (id: number) => {
    set((state) => {
      const next = new Set(state.selectedContentIds);
      next.delete(id);
      return { selectedContentIds: next };
    });
  },

  toggleSelection: (id: number) => {
    const { selectedContentIds } = get();
    if (selectedContentIds.has(id)) {
      get().removeFromSelection(id);
    } else {
      get().addToSelection(id);
    }
  },

  clearSelection: () => {
    set({ selectedContentIds: new Set<number>() });
  },

  isSelected: (id: number) => {
    return get().selectedContentIds.has(id);
  },
}));
