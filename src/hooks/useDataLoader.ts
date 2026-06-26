/**
 * useDataLoader Hook
 *
 * Handles app data loading and synchronization:
 * - Load libraries and contents from database
 * - Listen for clipboard events and auto-refresh
 * - Listen for library switching and load corresponding content
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import { Content, LibraryId, Library, asLibraryId } from "../types";
import { useLibraryStore, useModalStore, useContentUiStore, useContentDataStore } from "../store";
import { setSelectedContentId } from "../store/stateActions";
import { getLibraries, getContents, getContentsBulk } from "../api";
import { getValidSelectedLibraryId } from "../store/librarySelectionUtils";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import { LIBRARY_TYPE_CLIPBOARD } from "../constants/library";
import { EVENT_CLIPBOARD_NEW } from "../constants/tauriEvents";

// Global variables to track data loading status, prevent repeated loading caused by React StrictMode
let globalDataLoaded = false;
let globalLoadPromise: Promise<void> | null = null;

/**
 * Merge library contents, deduplicating by content ID.
 * Replaces existing contents for the target library while preserving others.
 */
function mergeLibraryContents(
  currentContents: Content[],
  libraryId: LibraryId,
  incomingContents: Content[],
): Content[] {
  const otherLibrariesContents = currentContents.filter((content) => content.library_id !== libraryId);
  const uniqueIncoming = new Map(incomingContents.map((content) => [content.id, content]));
  return [...otherLibrariesContents, ...uniqueIncoming.values()];
}

/**
 * Whether app store already has loaded data.
 */
function hasStoreData(): boolean {
  const libraries = useLibraryStore.getState().libraries;
  const contents = useContentDataStore.getState().contents;
  return libraries.length > 0 || contents.length > 0;
}

/**
 * Clear and reset a Tauri listener ref.
 */
function clearListenerRef(unlistenRef: MutableRefObject<(() => void) | null>): void {
  if (unlistenRef.current) {
    unlistenRef.current();
    unlistenRef.current = null;
  }
}

/**
 * Hook return value
 */
export interface UseDataLoaderReturn {
  /** Whether data is loading */
  isLoading: boolean;
  /** Loading error message */
  error: string | null;
  /** Reload data */
  refetch: () => Promise<void>;
}

/**
 * Data loading Hook
 *
 * Responsible for loading libraries and contents from backend database and listening for clipboard events
 */
export function useDataLoader(): UseDataLoaderReturn {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Refs for cleanup - Use independent refs to avoid conflicts
  const clipboardUnlistenRef = useRef<(() => void) | null>(null);
  const isInitializedRef = useRef(false);
  const reloadRequestIdRef = useRef(0);
  const librarySwitchRequestIdRef = useRef(0);

  /**
   * Load all libraries and contents
   * Use global state to ensure no repeated loading even if component remounts
   */
  const loadAllData = useCallback(async (force = false): Promise<void> => {
    if (force) {
      globalDataLoaded = false;
    }

    // If data has already been loaded, just read from store
    if (!force && globalDataLoaded && hasStoreData()) {
      setIsLoading(false);
      return;
    }

    // If loading is in progress, wait for completion
    if (globalLoadPromise) {
      await globalLoadPromise;
      if (!force) {
        return;
      }
      if (hasStoreData()) {
        setIsLoading(false);
        return;
      }
    }

    if (!isTauriEnvironment()) {
      // Browser dev mode — seed store with mock data so the UI is functional
      // for frontend-only development (npm run dev). Content created in this
      // mode lives in-memory only; a page refresh discards all data.
      const now = Math.floor(Date.now() / 1000);
      const mockLibrary: Library = {
        id: asLibraryId(1),
        name: "Clipboard (Dev)",
        library_type: LIBRARY_TYPE_CLIPBOARD,
        position: 0,
        created_at: now,
        updated_at: now,
      };
      useLibraryStore.getState().setLibraries([mockLibrary]);
      useLibraryStore.getState().setSelectedLibraryId(mockLibrary.id);
      useContentDataStore.getState().setContents([]);
      globalDataLoaded = true;
      globalLoadPromise = null;
      console.info("[useDataLoader] Browser dev mode — seeded store with mock library");
      setIsLoading(false);
      return;
    }

    // Create loading Promise
    globalLoadPromise = (async () => {
      setIsLoading(true);
      setError(null);

      try {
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
        const errorMessage = err instanceof Error ? err.message : String(err);
        setError(errorMessage);
        setIsLoading(false);
      } finally {
        globalLoadPromise = null;
      }
    })();

    return globalLoadPromise;
  }, []);

  /**
   * Reload one library's contents and merge into global store.
   * Uses request ID to ignore stale results when called rapidly.
   */
  const reloadLibraryContents = useCallback(
    async (libraryId: LibraryId, options: { trackNewClipboardContent?: boolean } = {}): Promise<void> => {
      if (!isTauriEnvironment()) {
        return;
      }

      const { trackNewClipboardContent = false } = options;
      const currentContents = useContentDataStore.getState().contents;
      const requestId = ++reloadRequestIdRef.current;

      const oldContentIds = new Set(
        currentContents.filter((content) => content.library_id === libraryId).map((content) => content.id),
      );

      try {
        const contents = await getContents(libraryId);

        if (requestId !== reloadRequestIdRef.current) {
          return;
        }

        const latestContents = useContentDataStore.getState().contents;
        const newContents = mergeLibraryContents(latestContents, libraryId, contents);

        useContentDataStore.getState().setContents(newContents);

        if (trackNewClipboardContent && useLibraryStore.getState().selectedLibraryId === libraryId) {
          const newContent = contents.find((content) => !oldContentIds.has(content.id));
          if (newContent) {
            useContentUiStore.getState().setLastAddedContentId(newContent.id);
            setSelectedContentId(newContent.id);
          }
        }
      } catch (err) {
        console.error(`[useDataLoader] Failed to reload contents for library ${libraryId}:`, err);
      }
    },
    [],
  );

  /** Skips reload when any modal is open to avoid disrupting in-progress editing. */
  const reloadClipboardLibrary = useCallback(async (): Promise<void> => {
    if (!isTauriEnvironment()) {
      return;
    }

    if (useModalStore.getState().isAnyModalOpen()) {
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

  // Initial load
  useEffect(() => {
    // Prevent StrictMode double call
    if (isInitializedRef.current) {
      return;
    }
    isInitializedRef.current = true;

    // Start loading immediately
    loadAllData().catch((err) => {
      console.error("[useDataLoader] Unhandled error in loadAllData:", err);
      setIsLoading(false);
    });

    return () => {
      // Clean up clipboard listener
      clearListenerRef(clipboardUnlistenRef);
    };
  }, [loadAllData]);

  // Listen for clipboard new content events
  useEffect(() => {
    if (!isTauriEnvironment()) {
      return;
    }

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

  // Sync clipboard library when window regains focus in case events were missed while hidden.
  useEffect(() => {
    if (!isTauriEnvironment()) {
      return;
    }

    const handleFocus = () => {
      void reloadClipboardLibrary();
    };

    window.addEventListener("focus", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, [reloadClipboardLibrary]);

  // Listen for library switching, lazy load content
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

    if (isTauriEnvironment()) {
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
    }

    return () => {
      librarySwitchRequestIdRef.current += 1;
    };
  }, [selectedLibraryId]);

  return { isLoading, error, refetch: () => loadAllData(true) };
}
