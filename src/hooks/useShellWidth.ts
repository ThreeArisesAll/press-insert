import { useCallback, useLayoutEffect, useState } from "react";

function getViewportWidth(): number {
  return typeof window !== "undefined" && Number.isFinite(window.innerWidth) && window.innerWidth > 0 ?
      window.innerWidth
    : 800;
}

/**
 * Tracks the outer application shell width (full window width, independent of
 * whether the 214px left library sidebar is currently expanded). Used to enforce
 * the shared `<= 760px` narrow-window auto-lock without layout oscillation.
 */
export function useShellWidth() {
  const [shellElement, setShellElement] = useState<HTMLDivElement | null>(null);
  const [shellWidth, setShellWidth] = useState<number>(getViewportWidth);

  const shellContainerRef = useCallback((node: HTMLDivElement | null) => {
    setShellElement(node);
  }, []);

  useLayoutEffect(() => {
    const updateWidth = () => {
      const measured = shellElement && shellElement.clientWidth > 0 ? shellElement.clientWidth : getViewportWidth();
      setShellWidth((current) => (current === measured ? current : measured));
    };

    updateWidth();

    if (shellElement && typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(shellElement);
      window.addEventListener("resize", updateWidth);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", updateWidth);
      };
    }

    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, [shellElement]);

  return { shellContainerRef, shellWidth };
}
