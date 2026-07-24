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
      const refreshedContents = await getContentsBulkApi(refreshedLibraries.map((library) => library.id));
      const validSelectedId = getValidSelectedLibraryId(
        refreshedLibraries,
        useLibraryStore.getState().selectedLibraryId,
      );

      setLibraries(refreshedLibraries);
      useContentDataStore.getState().setContents(refreshedContents);
      setSelectedLibraryId(validSelectedId);
    } catch (error) {
      console.error("[useLibraryRefresh] Failed to reload all data:", error);
    }
  }, [setLibraries, setSelectedLibraryId]);

  return { reloadAllData };
}
