import { create } from "zustand";

interface ContentDragSelectionState {
  sourceLibraryId: number | null;
  draggedContentIds: number[];
  isCrossLibraryDrag: boolean;
  beginDrag: (sourceLibraryId: number | null, draggedContentIds: number[]) => void;
  updateTargetLibraryId: (targetLibraryId: number | null) => void;
  clearDrag: () => void;
}

const DEFAULT_CONTENT_DRAG_SELECTION_STATE = {
  sourceLibraryId: null,
  draggedContentIds: [],
  isCrossLibraryDrag: false,
};

export const useContentDragSelectionStore = create<ContentDragSelectionState>((set) => ({
  ...DEFAULT_CONTENT_DRAG_SELECTION_STATE,

  beginDrag: (sourceLibraryId, draggedContentIds) => {
    const normalizedDraggedContentIds = [...new Set(draggedContentIds)];
    set({
      sourceLibraryId,
      draggedContentIds: normalizedDraggedContentIds,
      isCrossLibraryDrag: false,
    });
  },

  updateTargetLibraryId: (targetLibraryId) => {
    set((state) => {
      if (targetLibraryId == null || state.sourceLibraryId == null) {
        return state;
      }

      const nextIsCrossLibraryDrag = targetLibraryId !== state.sourceLibraryId;
      if (state.isCrossLibraryDrag === nextIsCrossLibraryDrag) {
        return state;
      }

      return {
        ...state,
        isCrossLibraryDrag: nextIsCrossLibraryDrag,
      };
    });
  },

  clearDrag: () => {
    set(DEFAULT_CONTENT_DRAG_SELECTION_STATE);
  },
}));
