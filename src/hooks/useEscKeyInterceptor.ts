import { useCallback, useRef } from "react";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { useNotificationStore } from "../store";

interface UseEscKeyInterceptorOptions {
  enabled?: boolean;
  onEscIntercepted?: () => void;
}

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

      event.preventDefault();
      stopGlobalKeydownDispatch(event);

      onEscIntercepted?.();
    },
    [enabled, enqueueNotification, onEscIntercepted],
  );

  useGlobalKeydown(handleEscKey, { enabled, priority: 100 });
}

export type { UseEscKeyInterceptorOptions };
