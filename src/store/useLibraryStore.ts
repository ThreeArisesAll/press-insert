/**
 * Library state slice.
 *
 * Owns the library list and the currently selected library ID. Libraries are
 * loaded from the database via useDataLoader and intentionally not persisted
 * in production (Tauri), but `selectedLibraryId` is persisted so a returning
 * user lands on the same library they had open.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getValidSelectedLibraryId } from "./librarySelectionUtils";
import type { Library } from "../types";

function updateCollectionItemWithTimestamp<T extends { id: number; updated_at: number }>(
  items: T[],
  id: number,
  updates: Partial<Omit<T, "id" | "created_at">>,
): T[] {
  const updatedAt = Date.now();
  return items.map((item) => (item.id === id ? { ...item, ...updates, updated_at: updatedAt } : item));
}

export interface LibraryStoreState {
  libraries: Library[];
  selectedLibraryId: number | null;

  setLibraries: (libraries: Library[]) => void;
  createLibrary: (library: Library) => void;
  updateLibrary: (id: number, updates: Partial<Omit<Library, "id" | "created_at">>) => void;
  /**
   * Remove a library and re-resolve the selected library ID. Does NOT touch
   * the contents list — callers that need cascading content removal must
   * call useContentDataStore.removeContentsByLibrary separately. The
   * useAppStore facade exposes a cross-cutting `deleteLibrary` that wires
   * both calls together.
   */
  deleteLibrary: (id: number) => void;
  setSelectedLibraryId: (id: number | null) => void;
  getSelectedLibrary: () => Library | undefined;
}

export const useLibraryStore = create<LibraryStoreState>()(
  persist(
    (set, get) => ({
      libraries: [],
      selectedLibraryId: null,

      setLibraries: (libraries) =>
        set((state) => ({
          libraries,
          selectedLibraryId: getValidSelectedLibraryId(libraries, state.selectedLibraryId),
        })),
      createLibrary: (library) => set((state) => ({ libraries: [...state.libraries, library] })),
      updateLibrary: (id, updates) =>
        set((state) => ({ libraries: updateCollectionItemWithTimestamp(state.libraries, id, updates) })),
      deleteLibrary: (id) =>
        set((state) => {
          const remainingLibraries = state.libraries.filter((lib) => lib.id !== id);
          return {
            libraries: remainingLibraries,
            selectedLibraryId: getValidSelectedLibraryId(
              remainingLibraries,
              state.selectedLibraryId === id ? null : state.selectedLibraryId,
            ),
          };
        }),
      setSelectedLibraryId: (id) => set({ selectedLibraryId: id }),
      getSelectedLibrary: () => {
        const state = get();
        return state.libraries.find((lib) => lib.id === state.selectedLibraryId);
      },
    }),
    { name: "press-insert-library-storage", partialize: (state) => ({ selectedLibraryId: state.selectedLibraryId }) },
  ),
);

export const useLibraries = () => useLibraryStore((state) => state.libraries);

export const useLibraryActions = () =>
  useLibraryStore((state) => ({
    setLibraries: state.setLibraries,
    createLibrary: state.createLibrary,
    updateLibrary: state.updateLibrary,
    deleteLibrary: state.deleteLibrary,
    setSelectedLibraryId: state.setSelectedLibraryId,
  }));
