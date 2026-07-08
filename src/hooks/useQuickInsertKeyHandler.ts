import { useCallback } from "react";
import { useContentDataStore, useInputModeStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import type { CopyPasteResult } from "../api";
import { executeOrderedContentInsert } from "../utils/insertExecution";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import { useGlobalKeydown } from "./useGlobalKeydown";
import { playSound } from "../utils/sound";

const QUICK_INSERT_BLOCKED_TAGS = ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"];

export interface UseQuickInsertKeyHandlerOptions {
  onInserted?: (result: CopyPasteResult) => void;
  onError?: (error: unknown) => void;
  enabled?: boolean;
}

export function useQuickInsertKeyHandler(options: UseQuickInsertKeyHandlerOptions = {}): void {
  const { onInserted, onError, enabled = true } = options;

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
        .map(
          (selectedId) => useContentDataStore.getState().contents.find((content) => content.id === selectedId) ?? null,
        )
        .filter((content): content is NonNullable<typeof content> => Boolean(content));

      event.preventDefault();
      event.stopPropagation();

      const contentsToInsert =
        orderedSelectedContents.length > 0 ?
          orderedSelectedContents
        : [useContentDataStore.getState().contents.find((c) => c.id === currentSelectedContentId) ?? null];
      void executeOrderedContentInsert(contentsToInsert)
        .then((result) => {
          if (!result) return;
          if (result.success) {
            playSound("/sounds/success-2.mp3");
          }
          onInserted?.(result);
        })
        .catch((error: unknown) => {
          console.error("[useQuickInsertKeyHandler] Quick insert failed:", error);
          onError?.(error);
        });
    },
    [onInserted, onError],
  );

  useGlobalKeydown(handleKeyDown, { enabled, priority: 50 });
}

export default useQuickInsertKeyHandler;
