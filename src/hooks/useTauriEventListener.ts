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
  // ponytail: latest-ref pattern — inline-arrow callers would re-register
  // the listener every render if these sat in the effect deps.
  const handlerRef = useRef(handler);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    handlerRef.current = handler;
    onErrorRef.current = onError;
  }, [handler, onError]);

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
        onErrorRef.current?.(error);
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [enabled, eventName]);
}
