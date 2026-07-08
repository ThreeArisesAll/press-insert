import { useCallback } from "react";
import type { ContentId, Library } from "../types";
import { asLibraryId, type LibraryId } from "../types";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { useNotificationStore } from "../store";
import {
  createLibrary as createLibraryApi,
  updateLibrary as updateLibraryApi,
  deleteLibrary as deleteLibraryApi,
  reorderLibraries as reorderLibrariesApi,
} from "../api";
import { clearContentSelection } from "../store/stateActions";
import { playSound } from "../utils/sound";
import { moveContentsBetweenLibraries } from "../store/useContentDataStore";

interface UseLibraryHandlersOptions {
  libraryById: Map<LibraryId, Library>;
  selectedLibraryId: LibraryId | null;
  openRenameLibraryModal: (id: LibraryId) => void;
  openDeleteLibraryModal: (id: LibraryId) => void;
  openClearLibraryModal: () => void;
  openCreateContentModal: () => void;
}

export function useLibraryHandlers({
  libraryById,
  selectedLibraryId,
  openRenameLibraryModal,
  openDeleteLibraryModal,
  openClearLibraryModal,
  openCreateContentModal,
}: UseLibraryHandlersOptions) {
  const setSelectedLibraryId = useLibraryStore((state) => state.setSelectedLibraryId);

  const handleCreateLibrary = useCallback(
    async (name: string) => {
      try {
        const createdLibrary = await createLibraryApi(name, "custom");
        useLibraryStore.getState().createLibrary(createdLibrary);
        setSelectedLibraryId(createdLibrary.id);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error("Failed to create library:", errorMessage);
        throw new Error(errorMessage);
      }
    },
    [setSelectedLibraryId],
  );

  const handleRenameLibrary = useCallback(async (id: LibraryId, name: string) => {
    try {
      const updatedLibrary = await updateLibraryApi(id, name);
      useLibraryStore
        .getState()
        .updateLibrary(id, { name: updatedLibrary.name, updated_at: updatedLibrary.updated_at });
    } catch (error) {
      console.error("Failed to rename library:", error);
      const message = error instanceof Error ? error.message : String(error);
      useNotificationStore.getState().enqueue({ message: `Failed to rename library: ${message}`, type: "error" });
    }
  }, []);

  const handleDeleteLibrary = useCallback(async (id: LibraryId) => {
    try {
      await deleteLibraryApi(id);
      useLibraryStore.getState().deleteLibrary(id);
      useContentDataStore.getState().removeContentsByLibrary(id);
    } catch (error) {
      console.error("Failed to delete library:", error);
      const message = error instanceof Error ? error.message : String(error);
      useNotificationStore.getState().enqueue({ message: `Failed to delete library: ${message}`, type: "error" });
    }
  }, []);

  const handleClearLibrarySuccess = useCallback(() => {
    if (selectedLibraryId === null) return;
    const contentState = useContentDataStore.getState();
    const remainingContents = contentState.contents.filter((content) => content.library_id !== selectedLibraryId);
    contentState.setContents(remainingContents);
  }, [selectedLibraryId]);

  const handleMoveContents = useCallback(async (contentIds: ContentId[], toLibraryId: LibraryId) => {
    useContentUiStore.getState().setMoveState({ isLoading: true, errorMessage: null });
    const result = await moveContentsBetweenLibraries(contentIds, toLibraryId);
    if (result.ok) {
      useContentUiStore.getState().clearMoveState();
    } else {
      useContentUiStore.getState().setMoveState({ isLoading: false, errorMessage: result.message });
    }
    clearContentSelection();
  }, []);

  const handleMoveToLibrary = useCallback((libraryId: string) => {
    const { sharedSwapContentIds } = useContentUiStore.getState();
    if (sharedSwapContentIds.length === 0) return;

    const targetLibraryId = parseInt(libraryId, 10);
    useContentUiStore.getState().setMoveState({ isLoading: true, errorMessage: null });
    void moveContentsBetweenLibraries(sharedSwapContentIds, asLibraryId(targetLibraryId)).then((result) => {
      if (result.ok) {
        useContentUiStore.getState().clearMoveState();
      } else {
        useContentUiStore.getState().setMoveState({ isLoading: false, errorMessage: result.message });
      }
      useContentUiStore.getState().clearSharedSwapContentIds();
      playSound("/sounds/success-3.mp3");
    });
  }, []);

  // ponytail: left/right were near-duplicates differing only in swap direction.
  const reorderLibrary = useCallback(async (libraryId: string, direction: -1 | 1) => {
    const libraryIdNum = parseInt(libraryId, 10);
    const libraryState = useLibraryStore.getState();
    const librariesSnapshot = libraryState.libraries;

    const customLibraries = librariesSnapshot
      .filter((lib) => lib.library_type !== "clipboard")
      .sort((a, b) => a.position - b.position);

    const currentIndex = customLibraries.findIndex((lib) => lib.id === libraryIdNum);
    const target = currentIndex + direction;
    if (currentIndex < 0 || target < 0 || target >= customLibraries.length) return;

    const reordered = [...customLibraries];
    [reordered[target], reordered[currentIndex]] = [reordered[currentIndex], reordered[target]];

    try {
      await reorderLibrariesApi(reordered.map((lib) => lib.id));
      const updatedLibraries = librariesSnapshot.map((lib) => {
        if (lib.library_type === "clipboard") return lib;
        return { ...lib, position: reordered.findIndex((r) => r.id === lib.id) };
      });
      libraryState.setLibraries(updatedLibraries);
    } catch (error) {
      console.error("Failed to reorder libraries:", error);
      const message = error instanceof Error ? error.message : String(error);
      useNotificationStore.getState().enqueue({ message: `Failed to reorder library: ${message}`, type: "error" });
    }
  }, []);

  const handleMoveLibraryLeft = useCallback((libraryId: string) => reorderLibrary(libraryId, -1), [reorderLibrary]);
  const handleMoveLibraryRight = useCallback((libraryId: string) => reorderLibrary(libraryId, 1), [reorderLibrary]);

  const handleRenameLibraryClick = useCallback(
    (libraryId: string) => openRenameLibraryModal(asLibraryId(parseInt(libraryId, 10))),
    [openRenameLibraryModal],
  );

  const handleDeleteLibraryClick = useCallback(
    (libraryId: string) => openDeleteLibraryModal(asLibraryId(parseInt(libraryId, 10))),
    [openDeleteLibraryModal],
  );

  const handleClearLibrary = useCallback(() => {
    openClearLibraryModal();
  }, [openClearLibraryModal]);

  const handleCreateContent = useCallback(() => {
    openCreateContentModal();
  }, [openCreateContentModal]);

  return {
    handleCreateLibrary,
    handleRenameLibrary,
    handleDeleteLibrary,
    handleClearLibrarySuccess,
    handleMoveContents,
    handleMoveToLibrary,
    handleMoveLibraryLeft,
    handleMoveLibraryRight,
    handleRenameLibraryClick,
    handleDeleteLibraryClick,
    handleClearLibrary,
    handleCreateContent,
  };
}
