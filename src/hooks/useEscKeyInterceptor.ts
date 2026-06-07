/**
 * ## useEscKeyInterceptor
 *
 * Registers a high-priority (100) global keydown handler for the Escape key.
 * Intercepts Escape events with guard logic before allowing them to propagate:
 *
 * 1. **Debounce guard** — ignores rapid repeated Escape presses.
 * 2. **Text input guard** — passes through if focus is in an `<input>`,
 *    `<textarea>`, or `contenteditable` element.
 * 3. **Dropdown guard** — passes through if focus is inside a `[role="listbox"]`,
 *    `[role="menu"]`, or `[role="dialog"]`.
 * 4. **Application-state guard** — passes through when in locate mode, combo
 *    mode, or swap mode.
 *
 * If none of the guards pass through, the Escape event is consumed and the
 * optional `onEscIntercepted` callback is invoked.
 *
 * @param options - {@link UseEscKeyInterceptorOptions}
 */
import { useCallback, useRef } from "react";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { useNotificationStore } from "../store";
import { useInputModeStore } from "../store/useInputModeStore";
import { useComboStore } from "../store/useComboStore";
import { useContentUiStore } from "../store";

interface UseEscKeyInterceptorOptions {
  enabled?: boolean;
  onEscIntercepted?: () => void;
}

const isTextInputFocused = (): boolean => {
  const active = document.activeElement;
  if (!active) return false;
  const tagName = active.tagName.toLowerCase();
  return tagName === "input" || tagName === "textarea" || active.getAttribute("contenteditable") === "true";
};

const isInsideDropdown = (): boolean => {
  const active = document.activeElement;
  if (!active) return false;
  const dropdown = active.closest("[role='listbox'], [role='menu'], [role='dialog']");
  return dropdown !== null;
};

const shouldPassthroughEsc = (): boolean => {
  if (useInputModeStore.getState().isLocateMode) {
    return true;
  }
  if (useComboStore.getState().comboState !== "normal") {
    return true;
  }
  if (useContentUiStore.getState().sharedSwapContentIds.length > 0) {
    return true;
  }
  return false;
};

export function useEscKeyInterceptor(options: UseEscKeyInterceptorOptions = {}) {
  const { enabled = true, onEscIntercepted } = options;
  const interceptedRef = useRef(false);
  const enqueueNotification = useNotificationStore((state) => state.enqueue);

  const handleEscKey = useCallback(
    (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || !enabled || interceptedRef.current) {
        return;
      }

      interceptedRef.current = true;
      setTimeout(() => {
        interceptedRef.current = false;
      }, 100);

      if (!isTextInputFocused() && !isInsideDropdown()) {
        event.preventDefault();

        if (shouldPassthroughEsc()) {
          onEscIntercepted?.();
          return;
        }

        stopGlobalKeydownDispatch(event);
      }

      onEscIntercepted?.();
    },
    [enabled, enqueueNotification, onEscIntercepted],
  );

  useGlobalKeydown(handleEscKey, { enabled, priority: 100 });
}

export type { UseEscKeyInterceptorOptions };
