import { useModalStore } from "../store/useModalStore";
import { shouldIgnoreKeyboardTarget } from "./keyboardTarget";

export function shouldSkipKeyboardEvent(e: KeyboardEvent): boolean {
  return useModalStore.getState().isAnyModalOpen() || shouldIgnoreKeyboardTarget(e.target);
}
