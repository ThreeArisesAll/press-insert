import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getContentsBulk as getContentsBulkApi } from "../api";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { getValidSelectedLibraryId } from "../store/librarySelectionUtils";
import type { Content, ContentId, Library, LibraryId } from "../types";

interface UseLibraryRefreshResult {
  reloadAllDataAfterImport: () => Promise<void>;
  replaceLibraryContents: (libraryId: LibraryId, libraryContents: Content[]) => void;
  syncLibrariesContents: (libraryIds: LibraryId[]) => Promise<void>;
}

export function useLibraryRefresh(): UseLibraryRefreshResult {
  const setLibraries = useLibraryStore((state) => state.setLibraries);
  const setSelectedLibraryId = useLibraryStore((state) => state.setSelectedLibraryId);

  const syncLibrariesContents = useCallback(async (libraryIds: LibraryId[]) => {
    const uniqueLibraryIds = Array.from(new Set(libraryIds));
    if (uniqueLibraryIds.length === 0) {
      return;
    }

    try {
      const refreshedContents = await getContentsBulkApi(uniqueLibraryIds);
      const contentState = useContentDataStore.getState();
      const remainingContents = contentState.contents.filter(
        (content) => !uniqueLibraryIds.includes(content.library_id),
      );

      contentState.setContents([...remainingContents, ...refreshedContents]);
    } catch (error) {
      console.error("[useLibraryRefresh] Failed to sync library contents:", error);
    }
  }, []);

  const replaceLibraryContents = useCallback((libraryId: LibraryId, libraryContents: Content[]) => {
    const contentState = useContentDataStore.getState();
    const remainingContents = contentState.contents.filter((content) => content.library_id !== libraryId);
    contentState.setContents([...remainingContents, ...libraryContents]);
  }, []);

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

  return { reloadAllDataAfterImport, replaceLibraryContents, syncLibrariesContents };
}
