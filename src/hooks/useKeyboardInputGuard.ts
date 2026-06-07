import { useCallback } from "react";
import { useModalStore } from "../store/useModalStore";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";

/**
 * Returns a guard function that checks whether a keyboard event should be
 * skipped due to an open modal or an editable target (input/textarea/contentEditable).
 * Shared by useQuickInsert and useComboInsert.
 */
export function useKeyboardInputGuard(): (e: KeyboardEvent) => boolean {
  return useCallback((e: KeyboardEvent): boolean => {
    if (useModalStore.getState().isAnyModalOpen()) {
      return true;
    }

    if (shouldIgnoreKeyboardTarget(e.target)) {
      return true;
    }

    return false;
  }, []);
}
