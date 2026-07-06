/**
 * ## useKeyboardNavigation
 *
 * Registers a global keydown handler (priority 5) for content-list keyboard
 * navigation. Handles:
 *
 * * **Arrow keys** — move selection up/down; with Ctrl/Cmd move library focus.
 * * **Home / End** — jump to first / last item.
 * * **PageUp / PageDown** — jump by {@link PAGE_JUMP_SIZE} (10 items).
 * * **Delete** — delete selected content.
 * * **Escape** — cancel swap mode if active.
 *
 * Works identically in both "content-list" and "search-results" scopes by
 * delegating to the caller-provided `navigateSelection` and `onSelectResult`
 * callbacks via the shared {@link handleNavigationKey} pure function.
 *
 * @param input - {@link UseKeyboardNavigationInput}
 * @returns {@link UseKeyboardNavigationReturn}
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

// ============================================================
// Key-to-direction mapping (shared by both navigation modes)
// ============================================================

const KEY_TO_DIRECTION: Record<string, NavigationDirection> = {
  ArrowUp: "prev",
  ArrowDown: "next",
  Home: "first",
  End: "last",
  PageUp: "prevPage",
  PageDown: "nextPage",
};

// ============================================================
// Unified navigation key handler
// ============================================================

type NavigateCallback = (direction: NavigationDirection, modifiers: { ctrlKey: boolean; shiftKey: boolean }) => void;

/**
 * Handle a navigation-related keyboard event by mapping the key to a direction
 * and delegating to the provided callback. Returns `true` if the event was
 * handled (key was a navigation key or Delete).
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

// ============================================================
// Hook
// ============================================================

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

export interface UseKeyboardNavigationReturn {
  handleGlobalKeyDown: (event: KeyboardEvent) => void;
}

export function useKeyboardNavigation(input: UseKeyboardNavigationInput): UseKeyboardNavigationReturn {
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

      // ContentList mode: delegate to navigateSelection
      if (navigateSelection) {
        const currentSelectedContentId = useContentDataStore.getState().selectedContentId;

        handleNavigationKey(
          event,
          (direction, modifiers) => navigateSelection(direction, modifiers.shiftKey),
          () => {
            if (currentSelectedContentId !== null) {
              const { selectedContentIds: latestSelectedContentIds, selectionScope: latestSelectionScope } =
                useSelectionStore.getState();
              openDeleteContentModal(
                currentSelectedContentId,
                resolveOrderedSelectionActionContentIds(
                  currentSelectedContentId,
                  latestSelectionScope === scope ? latestSelectedContentIds : [],
                ),
              );
            }
          },
        );
        return;
      }

      // SearchResultsList mode: inline navigation with onSelectResult
      if (onSelectResult && contentIdToIndex && selectedContentId !== undefined) {
        const currentIndex = selectedContentId !== null ? (contentIdToIndex.get(selectedContentId) ?? -1) : -1;
        const results = contents;

        handleNavigationKey(
          event,
          (direction, modifiers) => {
            const targetIndex = resolveNavigationTarget(currentIndex, direction, results.length, PAGE_JUMP_SIZE);
            if (targetIndex !== null) {
              // Preserve original behavior: ctrlKey only for prev/next directions
              const ctrlKey = direction === "prev" || direction === "next" ? modifiers.ctrlKey : false;
              // Mark as keyboard navigation so the handler selects (never
              // toggles/deselects) the target for plain navigation.
              onSelectResult(results[targetIndex], { ctrlKey, shiftKey: modifiers.shiftKey, isNavigation: true });
            }
          },
          () => {
            if (selectedContentId !== null) {
              const { selectedContentIds: latestSelectedContentIds, selectionScope: latestSelectionScope } =
                useSelectionStore.getState();
              openDeleteContentModal(
                selectedContentId,
                resolveOrderedSelectionActionContentIds(
                  selectedContentId,
                  latestSelectionScope === scope ? latestSelectedContentIds : [],
                ),
              );
            }
          },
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

  return { handleGlobalKeyDown };
}

// Export for testing
export { handleNavigationKey, KEY_TO_DIRECTION };
