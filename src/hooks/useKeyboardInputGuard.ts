import { useCallback } from "react";
import { useModalStore } from "../store/useModalStore";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";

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
