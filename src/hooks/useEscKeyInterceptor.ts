import { useRef } from "react";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { useInputModeStore } from "../store/useInputModeStore";
import { useContentUiStore } from "../store";

// ponytail: merged isTextInputFocused + isInsideDropdown — one activeElement read, one guard
const isInteractiveFocus = (): boolean => {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    active.getAttribute("contenteditable") === "true" ||
    active.closest("[role='listbox'], [role='menu'], [role='dialog']") !== null
  );
};

const shouldPassthroughEsc = (): boolean =>
  useInputModeStore.getState().inputMode === "locate" || useContentUiStore.getState().sharedSwapContentIds.length > 0;

export function useEscKeyInterceptor() {
  const interceptedRef = useRef(false);

  useGlobalKeydown(
    (event: KeyboardEvent) => {
      if (event.key !== "Escape" || interceptedRef.current) {
        return;
      }
      interceptedRef.current = true;
      setTimeout(() => {
        interceptedRef.current = false;
      }, 100);

      if (isInteractiveFocus()) {
        return;
      }
      event.preventDefault();
      if (!shouldPassthroughEsc()) {
        stopGlobalKeydownDispatch(event);
      }
    },
    { priority: 100 },
  );
}
