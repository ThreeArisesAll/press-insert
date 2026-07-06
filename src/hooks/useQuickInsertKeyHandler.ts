/**
 * useQuickInsertKeyHandler Hook
 *
 * Standalone Enter key quick insert handler
 * Can be used anywhere in the application without depending on InsertWindow component
 *
 * Features:
 * - Listens for global Enter key events
 * - Executes quick insert in normal mode
 * - Coordinates with combo/assemble modes to avoid conflicts
 */

import { useCallback } from "react";
import { useContentDataStore, useInputModeStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import type { CopyPasteResult } from "../api";
import { executeOrderedContentInsert } from "../utils/insertExecution";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import { useGlobalKeydown } from "./useGlobalKeydown";
import { playSound } from "../utils/sound";

const QUICK_INSERT_BLOCKED_TAGS = ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"];

/**
 * Hook configuration options
 */
export interface UseQuickInsertKeyHandlerOptions {
  /** Callback after quick insert succeeds */
  onInserted?: (result: CopyPasteResult) => void;
  /** Callback after quick insert fails */
  onError?: (error: unknown) => void;
  /** Whether enabled (default true) */
  enabled?: boolean;
}

/**
 * Quick insert keyboard handler Hook
 *
 * @example
 * ```tsx
 * function App() {
 *   useQuickInsertKeyHandler({
 *     onInserted: (result) => {
 *       if (result.needs_manual_paste) {
 *         toast.info('Please manually paste');
 *       }
 *     },
 *   });
 *   // ...
 * }
 * ```
 */
export function useQuickInsertKeyHandler(options: UseQuickInsertKeyHandlerOptions = {}): void {
  const { onInserted, onError, enabled = true } = options;

  // Enter key handler function
  // NOTE: Must be synchronous — useGlobalKeydown's dispatchKeydown does not await handlers.
  // Async work is fired-and-forgotten with void to keep event dispatch unblocked.
  const handleKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      const currentInputMode = useInputModeStore.getState().inputMode;

      // Only handle Enter key in normal mode
      // In combo or assemble mode, let useComboInsert handle it
      if (event.defaultPrevented || event.key !== "Enter" || currentInputMode !== "normal") {
        return;
      }

      if (
        shouldIgnoreKeyboardTarget(event.target, { blockedTags: QUICK_INSERT_BLOCKED_TAGS, blockIfInsideDialog: true })
      ) {
        return;
      }

      // Don't handle if no content selected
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

      // Prevent event propagation to stop other handlers
      event.preventDefault();
      event.stopPropagation();

      // Fire async insert without blocking the synchronous event dispatch chain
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
