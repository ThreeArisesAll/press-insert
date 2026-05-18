import { create } from "zustand";

interface ProjectedLibraryReorderPlacement {
  activeLibraryId: string;
  insertionIndex: number;
}

interface ProjectedLibraryReorderStoreState {
  placement: ProjectedLibraryReorderPlacement | null;
  setProjectedLibraryReorderPlacement: (placement: ProjectedLibraryReorderPlacement) => void;
  clearProjectedLibraryReorderPlacement: () => void;
  getProjectedLibraryReorderPlacement: () => ProjectedLibraryReorderPlacement | null;
}

export const useProjectedLibraryReorderStore = create<ProjectedLibraryReorderStoreState>(
  (set, get) => ({
    placement: null,
    setProjectedLibraryReorderPlacement: (placement) => {
      const current = get().placement;
      if (
        current &&
        current.activeLibraryId === placement.activeLibraryId &&
        current.insertionIndex === placement.insertionIndex
      ) {
        return;
      }

      set({ placement });
    },
    clearProjectedLibraryReorderPlacement: () => {
      if (get().placement === null) {
        return;
      }
      set({ placement: null });
    },
    getProjectedLibraryReorderPlacement: () => get().placement,
  }),
);
