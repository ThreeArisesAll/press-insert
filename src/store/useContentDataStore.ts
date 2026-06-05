/**
 * Content data state slice.
 *
 * Owns the in-memory content list and the keyboard-driven selection state
 * (selected + focus IDs for Shift+Arrow range extension). `contents` and
 * `selectedContentId` are loaded from the database via useDataLoader and
 * intentionally not persisted to localStorage; only `selectedContentId`
 * is persisted as part of the "remember last active selection" feature in
 * non-Tauri environments (kept in sync with useLibraryStore).
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import type { Content } from "../types";

function resolveSelectedContentId(contents: Content[], selectedContentId: number | null): number | null {
  if (selectedContentId === null) {
    return null;
  }
  return contents.some((content) => content.id === selectedContentId) ? selectedContentId : null;
}

function updateCollectionItemWithTimestamp<T extends { id: number; updated_at: number }>(
  items: T[],
  id: number,
  updates: Partial<Omit<T, "id" | "created_at">>,
): T[] {
  const updatedAt = Date.now();
  return items.map((item) => (item.id === id ? { ...item, ...updates, updated_at: updatedAt } : item));
}

export interface ContentDataStoreState {
  contents: Content[];
  selectedContentId: number | null;
  /** Keyboard focus ID used for Shift+Arrow range extension. Falls back to selectedContentId when null. */
  focusContentId: number | null;

  setContents: (contents: Content[]) => void;
  createContent: (content: Content) => void;
  updateContent: (id: number, updates: Partial<Omit<Content, "id" | "created_at">>) => void;
  deleteContent: (id: number) => void;
  setSelectedContentId: (id: number | null) => void;
  setFocusContentId: (id: number | null) => void;
  removeContentsByLibrary: (libraryId: number) => void;
}

export const useContentDataStore = create<ContentDataStoreState>()(
  persist(
    (set) => ({
      contents: [],
      selectedContentId: null,
      focusContentId: null,

      setContents: (contents) =>
        set((state) => ({ contents, selectedContentId: resolveSelectedContentId(contents, state.selectedContentId) })),
      createContent: (content) => set((state) => ({ contents: [...state.contents, content] })),
      updateContent: (id, updates) =>
        set((state) => ({ contents: updateCollectionItemWithTimestamp(state.contents, id, updates) })),
      deleteContent: (id) =>
        set((state) => ({
          contents: state.contents.filter((content) => content.id !== id),
          selectedContentId: state.selectedContentId === id ? null : state.selectedContentId,
        })),
      setSelectedContentId: (selectedContentId) => set({ selectedContentId }),
      setFocusContentId: (focusContentId) => set({ focusContentId }),
      removeContentsByLibrary: (libraryId) =>
        set((state) => ({ contents: state.contents.filter((content) => content.library_id !== libraryId) })),
    }),
    {
      name: "press-insert-content-storage",
      partialize: (state) => {
        if (isTauriEnvironment()) {
          return {};
        }
        return { contents: state.contents, selectedContentId: state.selectedContentId };
      },
    },
  ),
);

export const useContents = () => useContentDataStore((state) => state.contents);

export const useContentActions = () =>
  useContentDataStore((state) => ({
    setContents: state.setContents,
    createContent: state.createContent,
    updateContent: state.updateContent,
    deleteContent: state.deleteContent,
    setSelectedContentId: state.setSelectedContentId,
    setFocusContentId: state.setFocusContentId,
  }));
