import { useEffect, useRef, useState } from "react";
import type { DependencyList } from "react";

interface UseResolvedElementOptions {
  clearOnChange?: unknown;
  maxRetries?: number;
}

export function useResolvedElement<T extends HTMLElement>(
  resolveElement: () => T | null,
  dependencies: DependencyList,
  options: UseResolvedElementOptions = {},
): T | null {
  const { clearOnChange, maxRetries = 12 } = options;
  const [element, setElement] = useState<T | null>(null);
  const previousClearKeyRef = useRef(clearOnChange);

  useEffect(() => {
    const clearKeyChanged = previousClearKeyRef.current !== clearOnChange;
    previousClearKeyRef.current = clearOnChange;

    if (clearKeyChanged) {
      setElement((previous) => (previous === null ? previous : null));
    }

    let frameId = 0;
    let retries = 0;

    function syncElement(): void {
      const nextElement = resolveElement();
      if (nextElement) {
        setElement((previous) => (previous === nextElement ? previous : nextElement));
        return;
      }

      if (retries >= maxRetries) {
        return;
      }

      retries += 1;
      frameId = requestAnimationFrame(syncElement);
    }

    frameId = requestAnimationFrame(syncElement);
    return () => {
      if (frameId) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [clearOnChange, maxRetries, resolveElement, ...dependencies]);

  return element;
}
