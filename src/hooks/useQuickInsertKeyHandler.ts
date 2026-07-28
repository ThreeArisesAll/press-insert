import { useCallback } from "react";
import { useContentDataStore, useInputModeStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import { executeOrderedContentInsert } from "../utils/insertExecution";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import { useGlobalKeydown } from "./useGlobalKeydown";

const QUICK_INSERT_BLOCKED_TAGS = ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"];

export function useQuickInsertKeyHandler(onError?: (error: unknown) => void): void {
  const handleKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      const currentInputMode = useInputModeStore.getState().inputMode;

      if (event.defaultPrevented || event.key !== "Enter" || currentInputMode !== "normal") {
        return;
      }

      if (
        shouldIgnoreKeyboardTarget(event.target, { blockedTags: QUICK_INSERT_BLOCKED_TAGS, blockIfInsideDialog: true })
      ) {
        return;
      }

      const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
      if (currentSelectedContentId === null) {
        return;
      }

      const { selectedContentIds } = useSelectionStore.getState();
      const orderedSelectedContents = selectedContentIds
        .map((selectedId) => useContentDataStore.getState().contents.find((content) => content.id === selectedId))
        .filter((content): content is NonNullable<typeof content> => Boolean(content));

      event.preventDefault();
      event.stopPropagation();

      const contentsToInsert =
        orderedSelectedContents.length > 0 ?
          orderedSelectedContents
        : [useContentDataStore.getState().contents.find((c) => c.id === currentSelectedContentId)];
      void executeOrderedContentInsert(contentsToInsert).catch((error: unknown) => {
        console.error("[useQuickInsertKeyHandler] Quick insert failed:", error);
        onError?.(error);
      });
    },
    [onError],
  );

  useGlobalKeydown(handleKeyDown, { priority: 50 });
}
