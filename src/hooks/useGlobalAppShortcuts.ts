/**
 * ## useGlobalAppShortcuts
 *
 * Registers a single global keydown handler (priority 10) that manages
 * application-wide keyboard shortcuts. These shortcuts work regardless of
 * which element has focus (except when a modal is open or a text input is
 * focused).
 *
 * Shortcut map:
 * | Key              | Action                              |
 * |------------------|-------------------------------------|
 * | Escape           | Close license manager / clear selection |
 * | Cmd/Ctrl+R       | Reload the page                     |
 * | Cmd/Ctrl+Shift+N | Create a new library                |
 * | Cmd/Ctrl+N       | Create new content                  |
 * | Cmd/Ctrl+L       | Toggle libraries menu               |
 * | Cmd/Ctrl+A       | Select all content                  |
 * | Cmd/Ctrl+S       | Activate swap mode                  |
 * | ArrowLeft/Right  | Switch libraries / move libraries   |
 *
 * Library switching with Arrow keys: with Ctrl/Cmd held, moves the library
 * position instead of switching selection.
 *
 * @param options - {@link UseGlobalAppShortcutsOptions}
 */
import { useCallback } from "react";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { useModalStore, useContentDataStore, useLibraryStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import { clearContentSelectionInStores, selectAllContentInStores } from "../store/selectedContentSync";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import type { Content, ContentId, Library } from "../types";

function orderLibrariesForDisplay(libraries: Library[]): Library[] {
  const clipboardLibraries = libraries.filter((library) => library.library_type === "clipboard");
  const customLibraries = libraries
    .filter((library) => library.library_type !== "clipboard")
    .sort((a, b) => a.position - b.position);
  return [...clipboardLibraries, ...customLibraries];
}

interface UseGlobalAppShortcutsOptions {
  isLicenseManagerOpen: boolean;
  openCreateLibraryModal: () => void;
  openCreateContentModal: () => void;
  closeLicenseManager: () => void;
  isSearchActive: boolean;
  sortedSearchResults: Content[];
  currentLibraryContentIds: ContentId[];
  onMoveLibraryLeft?: (libraryId: string) => void;
  onMoveLibraryRight?: (libraryId: string) => void;
}

export function useGlobalAppShortcuts({
  isLicenseManagerOpen,
  openCreateLibraryModal,
  openCreateContentModal,
  closeLicenseManager,
  isSearchActive,
  sortedSearchResults,
  currentLibraryContentIds,
  onMoveLibraryLeft,
  onMoveLibraryRight,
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

    const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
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

      // Cmd/Ctrl + R → reload page
      // Cmd/Ctrl + Shift + R → hard reload
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "r") {
        event.preventDefault();
        window.location.reload();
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
        const currentSelectedLibraryId = useLibraryStore.getState().selectedLibraryId;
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

      // Ctrl/Cmd + A → select all content in current view
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && normalizedKey === "a") {
        event.preventDefault();
        if (isSearchActive) {
          const searchResultIds = sortedSearchResults.map((c) => c.id);
          if (searchResultIds.length > 0) {
            selectAllContentInStores(searchResultIds, "search-results");
          }
        } else {
          if (currentLibraryContentIds.length > 0) {
            selectAllContentInStores(currentLibraryContentIds, "content-list");
          }
        }
        return;
      }

      // Ctrl/Cmd + S → activate swap position for the current selection
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && normalizedKey === "s") {
        event.preventDefault();
        const expectedScope = isSearchActive ? "search-results" : "content-list";
        const { selectedContentIds, selectionScope } = useSelectionStore.getState();
        if (selectionScope !== expectedScope || selectedContentIds.length === 0) {
          return;
        }
        window.dispatchEvent(new CustomEvent("content-list:activate-swap", { detail: { source: expectedScope } }));
        return;
      }

      // Arrow navigation between libraries
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const modifier = event.metaKey || event.ctrlKey;

        if (modifier) {
          // Ctrl/Cmd + ArrowLeft/Right → move library position
          event.preventDefault();
          stopGlobalKeydownDispatch(event);

          const libraryState = useLibraryStore.getState();
          const selectedId = libraryState.selectedLibraryId;
          if (selectedId === null) return;

          const selectedLib = libraryState.libraries.find((lib) => lib.id === selectedId);
          if (selectedLib?.library_type === "clipboard") return;

          if (event.key === "ArrowLeft" && onMoveLibraryLeft) {
            onMoveLibraryLeft(selectedId.toString());
          } else if (event.key === "ArrowRight" && onMoveLibraryRight) {
            onMoveLibraryRight(selectedId.toString());
          }
        } else {
          // ArrowLeft/Right → switch selected library
          event.preventDefault();
          stopGlobalKeydownDispatch(event);

          const libraryState = useLibraryStore.getState();
          const stateLibraries = orderLibrariesForDisplay(libraryState.libraries);
          const currentSelectedId = libraryState.selectedLibraryId;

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
          libraryState.setSelectedLibraryId(nextLibraryId);
          clearContentSelectionInStores();

          requestAnimationFrame(() => {
            const libraryButton = document.querySelector(
              `[data-library-item="${nextLibraryId}"]`,
            ) as HTMLElement | null;
            libraryButton?.focus();
          });
        }
      }
    },
    [
      handleEscapeKey,
      openCreateLibraryModal,
      openCreateContentModal,
      isSearchActive,
      sortedSearchResults,
      currentLibraryContentIds,
      onMoveLibraryLeft,
      onMoveLibraryRight,
    ],
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 10 });
}
