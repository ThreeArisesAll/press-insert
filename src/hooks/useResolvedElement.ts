import { useEffect, useRef, useState } from "react";
import type { DependencyList } from "react";

interface UseResolvedElementOptions {
  clearOnChange?: unknown;
}

// ponytail: no caller overrides the cap; hardcoded to prevent runaway rAF when resolveElement never resolves.
const MAX_RETRIES = 12;

export function useResolvedElement<T extends HTMLElement>(
  resolveElement: () => T | null,
  dependencies: DependencyList,
  options: UseResolvedElementOptions = {},
): T | null {
  const { clearOnChange } = options;
  const [element, setElement] = useState<T | null>(null);
  const previousClearKeyRef = useRef(clearOnChange);

  useEffect(() => {
    const clearKeyChanged = previousClearKeyRef.current !== clearOnChange;
    previousClearKeyRef.current = clearOnChange;

    if (clearKeyChanged) {
      setElement(null);
    }

    let frameId = 0;
    let retries = 0;

    function syncElement(): void {
      const nextElement = resolveElement();
      if (nextElement) {
        setElement(nextElement);
        return;
      }

      if (retries >= MAX_RETRIES) {
        return;
      }

      retries += 1;
      frameId = requestAnimationFrame(syncElement);
    }

    frameId = requestAnimationFrame(syncElement);
    return () => cancelAnimationFrame(frameId);
  }, [clearOnChange, resolveElement, ...dependencies]);

  return element;
}
