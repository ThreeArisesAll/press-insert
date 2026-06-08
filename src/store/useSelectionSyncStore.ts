import { create } from "zustand";
import type { ContentId } from "../types";

interface SelectionSyncState {
  suppressReactiveClear: boolean;
  prevSelectedContentId: ContentId | null;
  setSuppressReactiveClear: (value: boolean) => void;
  setPrevSelectedContentId: (id: ContentId | null) => void;
}

export const useSelectionSyncStore = create<SelectionSyncState>()((set) => ({
  suppressReactiveClear: false,
  prevSelectedContentId: null,
  setSuppressReactiveClear: (value) => set({ suppressReactiveClear: value }),
  setPrevSelectedContentId: (id) => set({ prevSelectedContentId: id }),
}));
