import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getContentsBulk as getContentsBulkApi } from "../api/tauri";
import { useAppStore } from "../store";
import { getValidSelectedLibraryId } from "../store/librarySelectionUtils";
import type { Content, Library } from "../types";

interface UseLibraryRefreshResult {
  reloadAllDataAfterImport: () => Promise<void>;
  replaceLibraryContents: (libraryId: number, libraryContents: Content[]) => void;
  syncLibrariesContents: (libraryIds: number[]) => Promise<void>;
}

export function useLibraryRefresh(): UseLibraryRefreshResult {
  const setLibraries = useAppStore((state) => state.setLibraries);
  const setSelectedLibraryId = useAppStore((state) => state.setSelectedLibraryId);

  const syncLibrariesContents = useCallback(async (libraryIds: number[]) => {
    const uniqueLibraryIds = Array.from(new Set(libraryIds));
    if (uniqueLibraryIds.length === 0) {
      return;
    }

    try {
      const refreshedContents = await getContentsBulkApi(uniqueLibraryIds);
      const appState = useAppStore.getState();
      const remainingContents = appState.contents.filter(
        (content) => !uniqueLibraryIds.includes(content.library_id)
      );

      appState.setContents([...remainingContents, ...refreshedContents]);
    } catch (error) {
      console.error("[useLibraryRefresh] Failed to sync library contents:", error);
    }
  }, []);

  const replaceLibraryContents = useCallback((libraryId: number, libraryContents: Content[]) => {
    const appState = useAppStore.getState();
    const remainingContents = appState.contents.filter(
      (content) => content.library_id !== libraryId
    );
    appState.setContents([...remainingContents, ...libraryContents]);
  }, []);

  const reloadAllDataAfterImport = useCallback(async () => {
    try {
      const refreshedLibraries = await invoke<Library[]>("get_libraries");
      const refreshedContents = await getContentsBulkApi(
        refreshedLibraries.map((library) => library.id)
      );
      const validSelectedId = getValidSelectedLibraryId(
        refreshedLibraries,
        useAppStore.getState().selectedLibraryId
      );

      setLibraries(refreshedLibraries);
      useAppStore.getState().setContents(refreshedContents);
      setSelectedLibraryId(validSelectedId);
    } catch (error) {
      console.error("[useLibraryRefresh] Failed to reload data after import:", error);
    }
  }, [setLibraries, setSelectedLibraryId]);

  return {
    reloadAllDataAfterImport,
    replaceLibraryContents,
    syncLibrariesContents,
  };
}
