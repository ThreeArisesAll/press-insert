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
import {
  clearContentSelection,
  extendRangeContent,
  selectRangeContent,
  selectSingleContent,
  toggleCtrlSelectedContent,
  toggleSingleContent,
  setContentFocusId,
} from "../store/stateActions";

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
      clearContentSelection();
    },
    [setSelectedLibraryId],
  );

  const handleSelectSearchResult = useCallback(
    (content: Content, options?: { ctrlKey?: boolean; shiftKey?: boolean; isNavigation?: boolean }) => {
      setSelectedLibraryId(content.library_id);
      const isCtrl = options?.ctrlKey ?? false;
      const isShift = options?.shiftKey ?? false;
      const isNavigation = options?.isNavigation ?? false;

      if (isShift && isCtrl) {
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        extendRangeContent(content.id, resultContentIds, "search-results");
        setContentFocusId(content.id);
        return;
      }
      if (isShift) {
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        selectRangeContent(content.id, resultContentIds, "search-results");
        setContentFocusId(content.id);
        return;
      }
      if (isCtrl) {
        toggleCtrlSelectedContent(content.id, "search-results");
        setContentFocusId(content.id);
        return;
      }

      // Keyboard navigation must never toggle (deselect) the target — it
      // always lands on the target as a single selection. Plain clicks keep
      // the toggle semantics (click a selected-only item to deselect).
      if (isNavigation) {
        selectSingleContent(content.id, "search-results");
      } else {
        toggleSingleContent(content.id, "search-results");
      }
      setContentFocusId(content.id);
    },
    [setSelectedLibraryId, sortedSearchResults],
  );

  const handleLibraryContextMenu = useCallback((_libraryId: string, event: React.MouseEvent) => {
    event.preventDefault();
  }, []);

  const handleGoHome = useCallback(() => {
    setSelectedLibraryId(null);
    setSearchQuery("");
    clearContentSelection();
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
