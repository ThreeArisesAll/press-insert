import { useCallback, useRef } from "react";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { useNotificationStore } from "../store";
import { useAppStore } from "../store/useAppStore";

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

        if (useAppStore.getState().isLocateMode) {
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
