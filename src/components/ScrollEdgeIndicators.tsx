import React, { useState, useEffect, useRef } from "react";

/**
 * Scroll edge indicators for content list.
 * Includes bottom and top gradient indicators based on scroll position.
 */
interface ScrollEdgeIndicatorProps {
  /**
   * Scroll container element
   */
  scrollContainer: HTMLElement | null;
  /**
   * Whether the list is empty
   */
  isEmpty: boolean;
  /**
   * Indicator height, default 48px
   */
  height?: number;
  /**
   * Background color used by the fade overlay
   */
  backgroundColor?: string;
}

const SCROLL_THRESHOLD = 8;

export const MoreContentIndicator: React.FC<ScrollEdgeIndicatorProps> = ({
  scrollContainer,
  isEmpty,
  height = 64,
  backgroundColor = "hsl(var(--background))",
}) => {
  const [hasMoreContent, setHasMoreContent] = useState(false);
  const rafRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!scrollContainer || isEmpty) {
      setHasMoreContent(false);
      return;
    }

    // Check if there is more content
    const checkHasMore = () => {
      if (!scrollContainer) return;

      const { scrollTop, scrollHeight, clientHeight } = scrollContainer;
      const remaining = scrollHeight - scrollTop - clientHeight;
      // Show indicator when there's more than SCROLL_THRESHOLD px of content below the fold
      const isAtBottom = remaining <= SCROLL_THRESHOLD;
      const newValue = !isAtBottom;
      setHasMoreContent((prev) => (prev !== newValue ? newValue : prev));
    };

    // Use requestAnimationFrame to optimize scroll events
    const handleScroll = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = requestAnimationFrame(checkHasMore);
    };

    // Initial check
    checkHasMore();

    // Listen for scroll events
    scrollContainer.addEventListener("scroll", handleScroll, { passive: true });

    // Listen for container size changes
    const resizeObserver = new ResizeObserver(checkHasMore);
    resizeObserver.observe(scrollContainer);

    return () => {
      scrollContainer.removeEventListener("scroll", handleScroll);
      resizeObserver.disconnect();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [scrollContainer, isEmpty]);

  if (!hasMoreContent || isEmpty) {
    return null;
  }

  return (
    <div
      data-testid="more-content-indicator"
      className="absolute bottom-0 left-0 right-0 z-[90] pointer-events-none transition-opacity duration-200"
      style={{ height: `${height}px` }}
      aria-hidden="true"
    >
      {/* Gradient mask */}
      <div
        className="absolute inset-0"
        style={{
          background: `linear-gradient(to bottom, transparent, ${backgroundColor})`,
        }}
      />
    </div>
  );
};

/**
 * TopContentIndicator Component
 * Shows a gradient at the top when list has been scrolled down.
 */
export const TopContentIndicator: React.FC<ScrollEdgeIndicatorProps> = ({
  scrollContainer,
  isEmpty,
  height = 64,
  backgroundColor = "hsl(var(--background))",
}) => {
  const [hasScrolledDown, setHasScrolledDown] = useState(false);
  const rafRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!scrollContainer || isEmpty) {
      setHasScrolledDown(false);
      return;
    }

    const checkHasScrolledDown = () => {
      if (!scrollContainer) return;
      const newValue = scrollContainer.scrollTop > SCROLL_THRESHOLD;
      setHasScrolledDown((prev) => (prev !== newValue ? newValue : prev));
    };

    const handleScroll = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = requestAnimationFrame(checkHasScrolledDown);
    };

    checkHasScrolledDown();

    scrollContainer.addEventListener("scroll", handleScroll, { passive: true });

    const resizeObserver = new ResizeObserver(checkHasScrolledDown);
    resizeObserver.observe(scrollContainer);

    return () => {
      scrollContainer.removeEventListener("scroll", handleScroll);
      resizeObserver.disconnect();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [scrollContainer, isEmpty]);

  if (!hasScrolledDown || isEmpty) {
    return null;
  }

  return (
    <div
      data-testid="top-content-indicator"
      className="absolute top-0 left-0 right-0 z-[90] pointer-events-none transition-opacity duration-200"
      style={{ height: `${height}px` }}
      aria-hidden="true"
    >
      <div
        className="absolute inset-0"
        style={{
          background: `linear-gradient(to bottom, ${backgroundColor}, transparent)`,
        }}
      />
    </div>
  );
};
