import { useCallback } from "react";
import { Content, ContentId } from "../../types";
import { useModalStore } from "../../store/useModalStore";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useContentUiStore } from "../../store/useContentStore";
import { useSelectionStore } from "../../store/useSelectionStore";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "../useGlobalKeydown";
import { resolveOrderedSelectionActionContentIds } from "../../utils/actionTargets";
import { shouldIgnoreKeyboardTarget } from "../../utils/keyboardTarget";
import { resolveNavigationTarget, type NavigationDirection } from "../../components/ContentList/keyboardNavigation";
import { PAGE_JUMP_SIZE } from "../../components/ContentList/constants";
import { detectOS } from "../../lib/detectOS";

const KEY_TO_DIRECTION: Record<string, NavigationDirection> = {
  ArrowUp: "prev",
  ArrowDown: "next",
  Home: "first",
  End: "last",
  PageUp: "prevPage",
  PageDown: "nextPage",
};

type NavigateCallback = (direction: NavigationDirection, modifiers: { ctrlKey: boolean; shiftKey: boolean }) => void;

function handleNavigationKey(
  event: KeyboardEvent,
  navigate: NavigateCallback,
  deleteHandler: () => void,
  options?: { allowHorizontalGridArrows?: boolean },
): boolean {
  let direction = KEY_TO_DIRECTION[event.key];
  if (!direction && options?.allowHorizontalGridArrows && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.key === "ArrowLeft") {
      direction = "left";
    } else if (event.key === "ArrowRight") {
      direction = "right";
    }
  }
  if (direction) {
    event.preventDefault();
    stopGlobalKeydownDispatch(event);
    navigate(direction, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey });
    return true;
  }

  // "Delete" (forward delete) works on all platforms.
  // On macOS the keyboard key labeled "Delete" sends "Backspace";
  // Cmd+Delete (= Cmd+Backspace) also triggers deletion.
  if (event.key === "Delete" || (event.key === "Backspace" && event.metaKey && detectOS() === "mac")) {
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
  columns?: number;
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
    columns = 1,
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

      const buildDeleteHandler = (id: ContentId | null) => () => {
        if (id === null) return;
        const { selectedContentIds, selectionScope } = useSelectionStore.getState();
        openDeleteContentModal(
          id,
          resolveOrderedSelectionActionContentIds(id, selectionScope === scope ? selectedContentIds : []),
        );
      };

      if (navigateSelection) {
        const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
        handleNavigationKey(
          event,
          (direction, modifiers) => navigateSelection(direction, modifiers.shiftKey),
          buildDeleteHandler(currentSelectedContentId),
          { allowHorizontalGridArrows: columns > 1 && currentSelectedContentId !== null },
        );
        return;
      }

      if (onSelectResult && contentIdToIndex && selectedContentId !== undefined) {
        const currentIndex = selectedContentId !== null ? (contentIdToIndex.get(selectedContentId) ?? -1) : -1;
        handleNavigationKey(
          event,
          (direction, modifiers) => {
            const targetIndex = resolveNavigationTarget(
              currentIndex,
              direction,
              contents.length,
              PAGE_JUMP_SIZE,
              columns,
            );
            if (targetIndex !== null) {
              const ctrlKey =
                direction === "prev" || direction === "next" || direction === "left" || direction === "right" ?
                  modifiers.ctrlKey
                : false;
              onSelectResult(contents[targetIndex], { ctrlKey, shiftKey: modifiers.shiftKey, isNavigation: true });
            }
          },
          buildDeleteHandler(selectedContentId),
          { allowHorizontalGridArrows: columns > 1 && selectedContentId !== null },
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
      columns,
      openDeleteContentModal,
      setSwapSourceContentIds,
    ],
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 20 });
}

export { handleNavigationKey, KEY_TO_DIRECTION };
