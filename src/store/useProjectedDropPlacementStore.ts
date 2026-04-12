import { create } from 'zustand';

/**
 * Projected drop placement for drag-and-drop operations
 * Tracks where a dragged item would be dropped within a library
 */
interface DropPlacement {
  /** ID of the sortable item being hovered (format: "{libraryId}-{contentId}") */
  activeSortableId: string;
  /** Index where the item would be inserted */
  insertionIndex: number;
}

interface DropPlacementStoreState {
  /** Map of library ID to projected drop placement */
  placements: Record<number, DropPlacement>;
  /** Set the projected drop placement for a specific library */
  setProjectedDropPlacement: (libraryId: number, placement: DropPlacement) => void;
  /** Clear the projected drop placement for a specific library */
  clearProjectedDropPlacement: (libraryId: number) => void;
  /** Clear all projected drop placements */
  clearAllProjectedDropPlacements: () => void;
  /** Get the projected drop placement for a specific library */
  getProjectedDropPlacement: (libraryId: number) => DropPlacement | null;
}

export const useProjectedDropPlacementStore = create<DropPlacementStoreState>((set, get) => ({
  placements: {},
  setProjectedDropPlacement: (libraryId, placement) => {
    // Early return if unchanged - prevents unnecessary set() call and subscriber notifications
    const current = get().placements[libraryId];
    if (
      current
      && current.activeSortableId === placement.activeSortableId
      && current.insertionIndex === placement.insertionIndex
    ) {
      return;
    }

    set((state) => ({
      placements: {
        ...state.placements,
        [libraryId]: placement,
      },
    }));
  },
  clearProjectedDropPlacement: (libraryId) => {
    set((state) => {
      if (!(libraryId in state.placements)) {
        return state;
      }
      const next = { ...state.placements };
      delete next[libraryId];
      return { placements: next };
    });
  },
  clearAllProjectedDropPlacements: () => {
    set({ placements: {} });
  },
  getProjectedDropPlacement: (libraryId) => {
    return get().placements[libraryId] ?? null;
  },
}));

