import { useEffect, useState } from "react";

/**
 * Mount/unmount + visible transition for dropdown-style overlays.
 *
 * On open: mounts immediately, flips `isVisible` on the next animation frame
 * so a CSS opacity transition can play.
 * On close: flips `isVisible` immediately, then unmounts after `unmountDelayMs`
 * so the fade-out can finish.
 */
export function useMountedTransition(isOpen: boolean, unmountDelayMs = 200) {
  const [isMounted, setIsMounted] = useState(false);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsMounted(true);
      const rafId = requestAnimationFrame(() => setIsVisible(true));
      return () => cancelAnimationFrame(rafId);
    }
    setIsVisible(false);
    const timerId = window.setTimeout(() => setIsMounted(false), unmountDelayMs);
    return () => clearTimeout(timerId);
  }, [isOpen, unmountDelayMs]);

  return { isMounted, isVisible };
}

/**
 * Tailwind class fragment for an opacity-toggled dropdown. Pair with a base
 * class string; the transition classes are included here so call sites don't
 * repeat `transition-opacity duration-200` plus the visible/hidden pair.
 */
export const dropdownTransitionClass = (open: boolean): string =>
  `transition-opacity duration-200 ${open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"}`;
