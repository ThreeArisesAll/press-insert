import { useCallback } from "react";
import { getContentsBulk as getContentsBulkApi, getLibraries } from "../api";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { getValidSelectedLibraryId } from "../store/librarySelectionUtils";
import type { Library } from "../types";

export function useLibraryRefresh() {
  const setLibraries = useLibraryStore((state) => state.setLibraries);
  const setSelectedLibraryId = useLibraryStore((state) => state.setSelectedLibraryId);

  const reloadAllData = useCallback(async () => {
    try {
      const refreshedLibraries = await getLibraries();
      const libraryIds = refreshedLibraries.map((library) => library.id);
      const refreshedContents = await getContentsBulkApi(libraryIds);
      const validSelectedId = getValidSelectedLibraryId(
        refreshedLibraries,
        useLibraryStore.getState().selectedLibraryId,
      );

      setLibraries(refreshedLibraries);
      const contentState = useContentDataStore.getState();
      const existingLibraryIds = new Set(libraryIds);
      for (const libraryId of new Set(contentState.contents.map((content) => content.library_id))) {
        if (!existingLibraryIds.has(libraryId)) {
          contentState.removeContentsByLibrary(libraryId);
        }
      }
      contentState.refreshLibrariesContents(libraryIds, refreshedContents);
      setSelectedLibraryId(validSelectedId);
    } catch (error) {
      console.error("[useLibraryRefresh] Failed to reload all data:", error);
    }
  }, [setLibraries, setSelectedLibraryId]);

  return { reloadAllData };
}
