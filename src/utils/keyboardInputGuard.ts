import { useModalStore } from "../store/useModalStore";
import { shouldIgnoreKeyboardTarget } from "./keyboardTarget";

/**
 * Whether a global keyboard event should be skipped (modal open or target is a text field).
 */
export function shouldSkipKeyboardEvent(e: KeyboardEvent): boolean {
  return useModalStore.getState().isAnyModalOpen() || shouldIgnoreKeyboardTarget(e.target);
}
