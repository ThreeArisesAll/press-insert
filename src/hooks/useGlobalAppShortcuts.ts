import { useCallback } from "react";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { useAppStore, useModalStore, useContentStore } from "../store";
import { clearContentSelectionInStores } from "../store/selectedContentSync";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import type { Library } from "../types";

function orderLibrariesForDisplay(libraries: Library[]): Library[] {
  const clipboardLibraries = libraries.filter((library) => library.library_type === "clipboard");
  const customLibraries = libraries.filter((library) => library.library_type !== "clipboard");
  return [...clipboardLibraries, ...customLibraries];
}

interface UseGlobalAppShortcutsOptions {
  isLicenseManagerOpen: boolean;
  openCreateLibraryModal: () => void;
  openCreateContentModal: () => void;
  closeLicenseManager: () => void;
}

export function useGlobalAppShortcuts({
  isLicenseManagerOpen,
  openCreateLibraryModal,
  openCreateContentModal,
  closeLicenseManager,
}: UseGlobalAppShortcutsOptions) {
  // Escape key: close license manager, or clear content selection
  const handleEscapeKey = useCallback((): boolean => {
    if (isLicenseManagerOpen) {
      closeLicenseManager();
      return true;
    }

    if (useModalStore.getState().isAnyModalOpen()) {
      return false;
    }

    const currentSelectedContentId = useContentStore.getState().selectedContentId;
    if (currentSelectedContentId !== null) {
      clearContentSelectionInStores();
      return true;
    }

    return false;
  }, [isLicenseManagerOpen, closeLicenseManager]);

  // Global keyboard handler
  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (handleEscapeKey()) {
          event.preventDefault();
        }
        return;
      }

      if (useModalStore.getState().isAnyModalOpen()) return;

      const target = event.target as HTMLElement | null;
      const isEditableTarget = shouldIgnoreKeyboardTarget(target, { blockedTags: ["INPUT", "TEXTAREA", "SELECT"] });
      const normalizedKey = event.key.length === 1 ? event.key.toLowerCase() : event.key;

      if (isEditableTarget) return;

      // Cmd/Ctrl + Shift + N → new library
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && normalizedKey === "n") {
        event.preventDefault();
        openCreateLibraryModal();
        return;
      }

      // Cmd/Ctrl + N → new content
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && normalizedKey === "n") {
        event.preventDefault();
        const currentSelectedLibraryId = useAppStore.getState().selectedLibraryId;
        if (currentSelectedLibraryId !== null) {
          openCreateContentModal();
        }
        return;
      }

      // Ctrl/Cmd + L → toggle libraries menu
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && normalizedKey === "l") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("libraries-menu:toggle"));
        return;
      }

      // Arrow navigation between libraries
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        stopGlobalKeydownDispatch(event);

        const state = useAppStore.getState();
        const stateLibraries = orderLibrariesForDisplay(state.libraries);
        const currentSelectedId = state.selectedLibraryId;

        if (stateLibraries.length === 0) return;

        const currentIndex = stateLibraries.findIndex((lib) => lib.id === currentSelectedId);
        const newIndex =
          currentIndex === -1 ?
            event.key === "ArrowRight" ?
              0
            : stateLibraries.length - 1
          : event.key === "ArrowRight" ? (currentIndex + 1) % stateLibraries.length
          : (currentIndex - 1 + stateLibraries.length) % stateLibraries.length;

        const nextLibraryId = stateLibraries[newIndex].id;
        state.setSelectedLibraryId(nextLibraryId);
        clearContentSelectionInStores();

        requestAnimationFrame(() => {
          const libraryButton = document.querySelector(`[data-library-item="${nextLibraryId}"]`) as HTMLElement | null;
          libraryButton?.focus();
        });
      }
    },
    [handleEscapeKey, openCreateLibraryModal, openCreateContentModal],
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 10 });
}
