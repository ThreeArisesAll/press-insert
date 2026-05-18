import { useEffect, useRef } from "react";
import { listen, type Event } from "@tauri-apps/api/event";

interface UseTauriEventListenerOptions {
  enabled?: boolean;
  onError?: (error: unknown) => void;
}

export function useTauriEventListener<T>(
  eventName: string,
  handler: (event: Event<T>) => void,
  options: UseTauriEventListenerOptions = {},
): void {
  const { enabled = true, onError } = options;
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | null = null;

    listen<T>(eventName, (event) => {
      handlerRef.current(event);
    })
      .then((cleanup) => {
        if (disposed) {
          cleanup();
          return;
        }
        unlisten = cleanup;
      })
      .catch((error) => {
        onError?.(error);
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [enabled, eventName, onError]);
}
