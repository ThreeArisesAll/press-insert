/**
 * useKeyboardNavigation — global keydown handler (priority 20) for content-list
 * keyboard nav: arrows/Home/End/PageUp-Down move selection, Delete deletes,
 * Escape cancels swap mode. Works in both "content-list" and "search-results"
 * scopes via caller-provided callbacks.
 */
import { useCallback } from "react";
import { Content, ContentId } from "../../types";
import { useModalStore } from "../../store/useModalStore";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useContentUiStore } from "../../store/useContentStore";
import { useSelectionStore } from "../../store/useSelectionStore";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "../useGlobalKeydown";
import { resolveOrderedSelectionActionContentIds } from "../../utils/moveSelection";
import { shouldIgnoreKeyboardTarget } from "../../utils/keyboardTarget";
import { resolveNavigationTarget, type NavigationDirection } from "../../components/ContentList/keyboardNavigation";
import { PAGE_JUMP_SIZE } from "../../components/ContentList/constants";

const KEY_TO_DIRECTION: Record<string, NavigationDirection> = {
  ArrowUp: "prev",
  ArrowDown: "next",
  Home: "first",
  End: "last",
  PageUp: "prevPage",
  PageDown: "nextPage",
};

type NavigateCallback = (direction: NavigationDirection, modifiers: { ctrlKey: boolean; shiftKey: boolean }) => void;

/**
 * Map a navigation/delete key to an action via the provided callbacks.
 * Returns `true` if the event was a navigation or Delete key.
 */
function handleNavigationKey(event: KeyboardEvent, navigate: NavigateCallback, deleteHandler: () => void): boolean {
  const direction = KEY_TO_DIRECTION[event.key];
  if (direction) {
    event.preventDefault();
    stopGlobalKeydownDispatch(event);
    navigate(direction, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey });
    return true;
  }

  if (event.key === "Delete") {
    event.preventDefault();
    stopGlobalKeydownDispatch(event);
    deleteHandler();
    return true;
  }

  return false;
}

export interface UseKeyboardNavigationInput {
  contents: Content[];
  scope: "content-list" | "search-results";
  swapSourceContentIds: ContentId[];
  setSwapSourceContentIds: React.Dispatch<React.SetStateAction<ContentId[]>>;
  navigateSelection?: (direction: NavigationDirection, shiftKey: boolean) => void;
  onSelectResult?: (
    content: Content,
    modifiers: { ctrlKey: boolean; shiftKey: boolean; isNavigation?: boolean },
  ) => void;
  contentIdToIndex?: Map<ContentId, number>;
  selectedContentId?: ContentId | null;
}

export function useKeyboardNavigation(input: UseKeyboardNavigationInput): void {
  const {
    contents,
    scope,
    swapSourceContentIds,
    setSwapSourceContentIds,
    navigateSelection,
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
  } = input;

  const isAnyModalOpen = useModalStore((s) => s.isAnyModalOpen);
  const openModal = useModalStore((s) => s.openModal);
  const openDeleteContentModal = useCallback(
    (contentId: ContentId, contentIds?: ContentId[]) => openModal("deleteContent", { contentId, contentIds }),
    [openModal],
  );

  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (contents.length === 0) return;

      if (event.key === "Escape" && swapSourceContentIds.length > 0) {
        event.preventDefault();
        stopGlobalKeydownDispatch(event);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();
        return;
      }

      if (isAnyModalOpen()) return;

      if (shouldIgnoreKeyboardTarget(event.target, { blockedTags: ["INPUT", "TEXTAREA", "SELECT"] })) {
        return;
      }

      // Shared delete handler: resolves the ordered selection for the delete modal.
      const buildDeleteHandler = (id: ContentId | null) => () => {
        if (id === null) return;
        const { selectedContentIds, selectionScope } = useSelectionStore.getState();
        openDeleteContentModal(
          id,
          resolveOrderedSelectionActionContentIds(id, selectionScope === scope ? selectedContentIds : []),
        );
      };

      // ContentList mode: delegate to navigateSelection
      if (navigateSelection) {
        const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
        handleNavigationKey(
          event,
          (direction, modifiers) => navigateSelection(direction, modifiers.shiftKey),
          buildDeleteHandler(currentSelectedContentId),
        );
        return;
      }

      // SearchResultsList mode: inline navigation with onSelectResult
      if (onSelectResult && contentIdToIndex && selectedContentId !== undefined) {
        const currentIndex = selectedContentId !== null ? (contentIdToIndex.get(selectedContentId) ?? -1) : -1;
        handleNavigationKey(
          event,
          (direction, modifiers) => {
            const targetIndex = resolveNavigationTarget(currentIndex, direction, contents.length, PAGE_JUMP_SIZE);
            if (targetIndex !== null) {
              // Preserve original behavior: ctrlKey only for prev/next directions
              const ctrlKey = direction === "prev" || direction === "next" ? modifiers.ctrlKey : false;
              // Mark as keyboard navigation so the handler selects (never
              // toggles/deselects) the target for plain navigation.
              onSelectResult(contents[targetIndex], { ctrlKey, shiftKey: modifiers.shiftKey, isNavigation: true });
            }
          },
          buildDeleteHandler(selectedContentId),
        );
      }
    },
    [
      contents,
      scope,
      swapSourceContentIds,
      isAnyModalOpen,
      navigateSelection,
      onSelectResult,
      contentIdToIndex,
      selectedContentId,
      openDeleteContentModal,
      setSwapSourceContentIds,
    ],
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 20 });
}

// Exported for testing
export { handleNavigationKey, KEY_TO_DIRECTION };
