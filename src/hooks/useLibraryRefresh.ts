import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getContentsBulk as getContentsBulkApi } from "../api";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { getValidSelectedLibraryId } from "../store/librarySelectionUtils";
import type { Library } from "../types";

export function useLibraryRefresh() {
  const setLibraries = useLibraryStore((state) => state.setLibraries);
  const setSelectedLibraryId = useLibraryStore((state) => state.setSelectedLibraryId);

  const reloadAllDataAfterImport = useCallback(async () => {
    try {
      const refreshedLibraries = await invoke<Library[]>("get_libraries");
      const refreshedContents = await getContentsBulkApi(refreshedLibraries.map((library) => library.id));
      const validSelectedId = getValidSelectedLibraryId(
        refreshedLibraries,
        useLibraryStore.getState().selectedLibraryId,
      );

      setLibraries(refreshedLibraries);
      useContentDataStore.getState().setContents(refreshedContents);
      setSelectedLibraryId(validSelectedId);
    } catch (error) {
      console.error("[useLibraryRefresh] Failed to reload data after import:", error);
    }
  }, [setLibraries, setSelectedLibraryId]);

  return { reloadAllDataAfterImport };
}
