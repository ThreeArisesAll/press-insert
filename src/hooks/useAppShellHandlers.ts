/**
 * useAppShellHandlers — all callback handlers extracted from AppShell.
 *
 * Reads minimal store state needed to construct handlers (openModal,
 * setSelectedLibraryId), and returns every handler that AppShell previously
 * defined inline.
 */
import { useCallback } from "react";
import type { Content, LibraryId } from "../types";
import { asLibraryId } from "../types";
import { useModalStore } from "../store/useModalStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import {
  clearContentSelectionInStores,
  extendRangeContentInStores,
  selectRangeContentInStores,
  toggleCtrlSelectedContentInStores,
  toggleSingleContentInStores,
} from "../store/selectedContentSync";

interface UseAppShellHandlersOptions {
  sortedSearchResults: Content[];
  setSearchQuery: (query: string) => void;
}

export function useAppShellHandlers({ sortedSearchResults, setSearchQuery }: UseAppShellHandlersOptions) {
  const openModal = useModalStore((state) => state.openModal);
  const setSelectedLibraryId = useLibraryStore((state) => state.setSelectedLibraryId);

  // ── Modal openers ──────────────────────────────────────────────────────────

  const openRenameLibraryModal = useCallback(
    (id: LibraryId) => openModal("renameLibrary", { libraryId: id }),
    [openModal],
  );
  const openDeleteLibraryModal = useCallback(
    (id: LibraryId) => openModal("deleteLibrary", { libraryId: id }),
    [openModal],
  );
  const openClearLibraryModal = useCallback(() => openModal("clearLibrary"), [openModal]);
  const openCreateContentModal = useCallback(() => openModal("createContent"), [openModal]);
  const openCreateLibraryModal = useCallback(() => openModal("createLibrary"), [openModal]);
  const openSettingsCenter = useCallback(() => openModal("settingsCenter"), [openModal]);
  const openLicenseManager = useCallback(() => openModal("licenseManager"), [openModal]);

  // ── Navigation handlers ────────────────────────────────────────────────────

  const handleSelectLibrary = useCallback(
    (libraryId: string) => {
      const id = parseInt(libraryId, 10);
      setSelectedLibraryId(asLibraryId(id));
      clearContentSelectionInStores();
    },
    [setSelectedLibraryId],
  );

  const handleSelectSearchResult = useCallback(
    (content: Content, options?: { ctrlKey?: boolean; shiftKey?: boolean }) => {
      setSelectedLibraryId(content.library_id);
      const isCtrl = options?.ctrlKey ?? false;
      const isShift = options?.shiftKey ?? false;

      if (isShift && isCtrl) {
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        extendRangeContentInStores(content.id, resultContentIds, "search-results");
        useContentDataStore.getState().setFocusContentId(content.id);
        return;
      }
      if (isShift) {
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        selectRangeContentInStores(content.id, resultContentIds, "search-results");
        useContentDataStore.getState().setFocusContentId(content.id);
        return;
      }
      if (isCtrl) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        useContentDataStore.getState().setFocusContentId(content.id);
        return;
      }

      toggleSingleContentInStores(content.id, "search-results");
      useContentDataStore.getState().setFocusContentId(content.id);
    },
    [setSelectedLibraryId, sortedSearchResults],
  );

  const handleLibraryContextMenu = useCallback((_libraryId: string, event: React.MouseEvent) => {
    event.preventDefault();
  }, []);

  const handleGoHome = useCallback(() => {
    setSelectedLibraryId(null);
    setSearchQuery("");
    clearContentSelectionInStores();
  }, [setSelectedLibraryId, setSearchQuery]);

  return {
    handleGoHome,
    handleLibraryContextMenu,
    handleSelectLibrary,
    handleSelectSearchResult,
    openClearLibraryModal,
    openCreateContentModal,
    openCreateLibraryModal,
    openDeleteLibraryModal,
    openLicenseManager,
    openRenameLibraryModal,
    openSettingsCenter,
  };
}
