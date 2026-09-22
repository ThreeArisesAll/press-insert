import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import { Content, LibraryId } from "../types";
import { useLibraryStore, useModalStore, useContentUiStore, useContentDataStore } from "../store";
import { selectSingleContent } from "../store/stateActions";
import { getLibraries, getContents, getContentsBulk, getVideoExtensionConfig } from "../api";
import { getValidSelectedLibraryId } from "../store/librarySelectionUtils";
import { LIBRARY_TYPE_CLIPBOARD } from "../constants/library";
import { EVENT_CLIPBOARD_NEW } from "../constants/tauriEvents";
import { initVideoExtensions } from "../utils/videoCompatibility";
import { errorMessage } from "../utils/errors";

let globalDataLoaded = false;
let globalLoadPromise: Promise<void> | null = null;

function mergeLibraryContents(
  currentContents: Content[],
  libraryId: LibraryId,
  incomingContents: Content[],
): Content[] {
  const otherLibrariesContents = currentContents.filter((content) => content.library_id !== libraryId);
  return [...otherLibrariesContents, ...incomingContents];
}

function hasStoreData(): boolean {
  const libraries = useLibraryStore.getState().libraries;
  const contents = useContentDataStore.getState().contents;
  return libraries.length > 0 || contents.length > 0;
}

function clearListenerRef(unlistenRef: MutableRefObject<(() => void) | null>): void {
  if (unlistenRef.current) {
    unlistenRef.current();
    unlistenRef.current = null;
  }
}

export interface UseDataLoaderReturn {
  isLoading: boolean;
  error: string | null;
  retry: () => Promise<void>;
}

export function useDataLoader(): UseDataLoaderReturn {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const clipboardUnlistenRef = useRef<(() => void) | null>(null);
  const isInitializedRef = useRef(false);
  const reloadRequestIdRef = useRef(0);
  const librarySwitchRequestIdRef = useRef(0);
  const pendingClipboardRefreshRef = useRef(false);
  const isAnyModalOpen = useModalStore((state) => state.openModals.size > 0 || state.externalDialogOpenCount > 0);

  const loadAllData = useCallback(async (): Promise<void> => {
    if (globalDataLoaded && hasStoreData()) {
      setIsLoading(false);
      return;
    }

    if (globalLoadPromise) {
      await globalLoadPromise;
      return;
    }

    globalLoadPromise = (async () => {
      setIsLoading(true);
      setError(null);

      try {
        // Sync video extension sets from the backend (single source of truth)
        // before any component reads them.
        const videoConfig = await getVideoExtensionConfig();
        initVideoExtensions(videoConfig);

        const libraries = await getLibraries();

        let allContents: Content[] = [];
        const libraryIds = libraries.map((library) => library.id);

        if (libraryIds.length > 0) {
          try {
            allContents = await getContentsBulk(libraryIds);
          } catch (bulkError) {
            console.error("[useDataLoader] Bulk content load failed, falling back to per-library loading:", bulkError);
            for (const library of libraries) {
              try {
                const contents = await getContents(library.id);
                allContents.push(...contents);
              } catch (err) {
                console.error(`[useDataLoader] Failed to load contents for library ${library.id}:`, err);
                throw err;
              }
            }
          }
        }

        const persistedId = useLibraryStore.getState().selectedLibraryId;
        const validLibraryId = getValidSelectedLibraryId(libraries, persistedId);

        useLibraryStore.getState().setLibraries(libraries);
        useContentDataStore.getState().setContents(allContents);
        useLibraryStore.getState().setSelectedLibraryId(validLibraryId);

        globalDataLoaded = true;
        setIsLoading(false);
      } catch (err) {
        console.error("[useDataLoader] Failed to load data:", err);
        const msg = errorMessage(err);
        setError(msg);
        setIsLoading(false);
      } finally {
        globalLoadPromise = null;
      }
    })();

    return globalLoadPromise;
  }, []);

  const reloadLibraryContents = useCallback(
    async (libraryId: LibraryId, options: { trackNewClipboardContent?: boolean } = {}): Promise<void> => {
      const { trackNewClipboardContent = false } = options;
      const currentContents = useContentDataStore.getState().contents;
      const requestId = ++reloadRequestIdRef.current;

      try {
        const contents = await getContents(libraryId);

        if (requestId !== reloadRequestIdRef.current) {
          return;
        }

        const latestContents = useContentDataStore.getState().contents;
        const newContents = mergeLibraryContents(latestContents, libraryId, contents);

        useContentDataStore.getState().setContents(newContents);

        if (trackNewClipboardContent && useLibraryStore.getState().selectedLibraryId === libraryId) {
          const oldDataById = new Map(
            currentContents
              .filter((c) => c.library_id === libraryId)
              .map((c) => [c.id, { position: c.position, updated_at: c.updated_at }] as const),
          );
          const changedItem = contents
            .filter((c) => {
              const old = oldDataById.get(c.id);
              return old === undefined || old.position !== c.position || old.updated_at !== c.updated_at;
            })
            .sort((a, b) => a.position - b.position)[0];
          if (changedItem) {
            useContentUiStore.getState().setLastAddedContentId(changedItem.id);
            selectSingleContent(changedItem.id, "content-list");
          }
        }
      } catch (err) {
        console.error(`[useDataLoader] Failed to reload contents for library ${libraryId}:`, err);
      }
    },
    [],
  );

  const reloadClipboardLibrary = useCallback(async (): Promise<void> => {
    if (useModalStore.getState().isAnyModalOpen()) {
      pendingClipboardRefreshRef.current = true;
      return;
    }

    const libraries = useLibraryStore.getState().libraries;
    const selectedLibraryId = useLibraryStore.getState().selectedLibraryId;

    const clipboardLibrary = libraries.find((library) => library.library_type === LIBRARY_TYPE_CLIPBOARD);

    if (!clipboardLibrary) {
      await loadAllData();
      return;
    }

    await reloadLibraryContents(clipboardLibrary.id, {
      trackNewClipboardContent: selectedLibraryId === clipboardLibrary.id,
    });
  }, [loadAllData, reloadLibraryContents]);

  useEffect(() => {
    if (isAnyModalOpen || !pendingClipboardRefreshRef.current) {
      return;
    }

    pendingClipboardRefreshRef.current = false;
    void reloadClipboardLibrary();
  }, [isAnyModalOpen, reloadClipboardLibrary]);

  useEffect(() => {
    if (isInitializedRef.current) {
      return;
    }
    isInitializedRef.current = true;

    loadAllData().catch((err) => {
      console.error("[useDataLoader] Unhandled error in loadAllData:", err);
      setIsLoading(false);
    });

    return () => {
      clearListenerRef(clipboardUnlistenRef);
    };
  }, [loadAllData]);

  useEffect(() => {
    let disposed = false;
    const setupClipboardListener = async () => {
      try {
        const unlisten = await listen(EVENT_CLIPBOARD_NEW, async () => {
          await reloadClipboardLibrary();
        });
        if (disposed) {
          unlisten();
          return;
        }
        clipboardUnlistenRef.current = unlisten;
      } catch (err) {
        console.error("[useDataLoader] Failed to setup clipboard listener:", err);
      }
    };

    setupClipboardListener();

    return () => {
      disposed = true;
      clearListenerRef(clipboardUnlistenRef);
    };
  }, [reloadClipboardLibrary]);

  useEffect(() => {
    const handleFocus = () => {
      void reloadClipboardLibrary();
    };

    window.addEventListener("focus", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, [reloadClipboardLibrary]);

  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);

  useEffect(() => {
    const currentId = selectedLibraryId;

    if (currentId === null) {
      return;
    }

    const hasContents = useContentDataStore.getState().contents.some((content) => content.library_id === currentId);

    if (hasContents) {
      return;
    }

    const requestId = ++librarySwitchRequestIdRef.current;
    getContents(currentId)
      .then((contents) => {
        const latestSelectedLibraryId = useLibraryStore.getState().selectedLibraryId;
        if (requestId !== librarySwitchRequestIdRef.current || latestSelectedLibraryId !== currentId) {
          return;
        }

        const latestContents = useContentDataStore.getState().contents;
        const mergedContents = mergeLibraryContents(latestContents, currentId, contents);
        useContentDataStore.getState().setContents(mergedContents);
      })
      .catch((err) => {
        console.error(`[useDataLoader] Failed to load contents for library ${currentId}:`, err);
      });

    return () => {
      librarySwitchRequestIdRef.current += 1;
    };
  }, [selectedLibraryId]);

  return { isLoading, error, retry: loadAllData };
}
