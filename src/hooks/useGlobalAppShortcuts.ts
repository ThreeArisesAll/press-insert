import { useCallback } from "react";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { useModalStore, useContentDataStore, useLibraryStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import { clearContentSelection, selectAllContent } from "../store/stateActions";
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
  isSearchActive: boolean;
  sortedSearchResults: Content[];
  currentLibraryContentIds: ContentId[];
  onMoveLibraryLeft?: (libraryId: string) => void;
  onMoveLibraryRight?: (libraryId: string) => void;
}

export function useGlobalAppShortcuts({
  isSearchActive,
  sortedSearchResults,
  currentLibraryContentIds,
  onMoveLibraryLeft,
  onMoveLibraryRight,
}: UseGlobalAppShortcutsOptions) {
  const handleEscapeKey = useCallback((): boolean => {
    const modalStore = useModalStore.getState();
    if (modalStore.isModalOpen("licenseManager")) {
      modalStore.closeModal("licenseManager");
      return true;
    }

    if (modalStore.isAnyModalOpen()) {
      return false;
    }

    const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
    if (currentSelectedContentId !== null) {
      clearContentSelection();
      return true;
    }

    return false;
  }, []);

  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (handleEscapeKey()) {
          event.preventDefault();
        }
        return;
      }

      const mod = event.metaKey || event.ctrlKey;

      if (mod && event.key.toLowerCase() === "r") {
        event.preventDefault();
        window.location.reload();
        return;
      }

      // WKWebView on macOS doesn't perform Cmd+A selectAll in text inputs
      // without a "Select All" menu item — but adding one lets macOS consume
      // the event before JS runs the custom select-all-content handler below.
      // Manual select() bridges the gap without a menu item.
      if (mod && !event.shiftKey && event.key.toLowerCase() === "a") {
        const target = event.target;
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
          event.preventDefault();
          target.select();
          return;
        }
      }

      if (useModalStore.getState().isAnyModalOpen()) return;

      const target = event.target as HTMLElement | null;
      if (shouldIgnoreKeyboardTarget(target, { blockedTags: ["INPUT", "TEXTAREA", "SELECT"] })) return;

      const normalizedKey = event.key.length === 1 ? event.key.toLowerCase() : event.key;

      if (mod && event.shiftKey && normalizedKey === "n") {
        event.preventDefault();
        useModalStore.getState().openModal("createLibrary");
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "n") {
        event.preventDefault();
        const currentSelectedLibraryId = useLibraryStore.getState().selectedLibraryId;
        if (currentSelectedLibraryId !== null) {
          useModalStore.getState().openModal("createContent");
        }
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "l") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("libraries-menu:toggle"));
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "a") {
        event.preventDefault();
        if (isSearchActive) {
          const searchResultIds = sortedSearchResults.map((c) => c.id);
          if (searchResultIds.length > 0) {
            selectAllContent(searchResultIds, "search-results");
          }
        } else {
          if (currentLibraryContentIds.length > 0) {
            selectAllContent(currentLibraryContentIds, "content-list");
          }
        }
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "s") {
        event.preventDefault();
        const expectedScope = isSearchActive ? "search-results" : "content-list";
        const { selectedContentIds, selectionScope } = useSelectionStore.getState();
        if (selectionScope !== expectedScope || selectedContentIds.length === 0) {
          return;
        }
        window.dispatchEvent(new CustomEvent("content-list:activate-swap", { detail: { source: expectedScope } }));
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "m") {
        event.preventDefault();
        const expectedScope = isSearchActive ? "search-results" : "content-list";
        const { selectedContentId } = useContentDataStore.getState();
        if (selectedContentId === null) {
          return;
        }
        window.dispatchEvent(new CustomEvent("content-list:toggle-star", { detail: { source: expectedScope } }));
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "d") {
        event.preventDefault();
        const expectedScope = isSearchActive ? "search-results" : "content-list";
        const { selectedContentId } = useContentDataStore.getState();
        if (selectedContentId === null) {
          return;
        }
        window.dispatchEvent(new CustomEvent("content-list:duplicate", { detail: { source: expectedScope } }));
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "w") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("quick-settings:toggle-window-behavior"));
        return;
      }

      if (mod && !event.shiftKey && normalizedKey === "b") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("quick-settings:toggle-auto-space"));
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (mod) {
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
          clearContentSelection();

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
      isSearchActive,
      sortedSearchResults,
      currentLibraryContentIds,
      onMoveLibraryLeft,
      onMoveLibraryRight,
    ],
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 10 });
}
