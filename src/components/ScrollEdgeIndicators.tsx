import React, { useState, useEffect, useRef } from "react";

interface ScrollEdgeIndicatorsProps {
  scrollContainer: HTMLElement | null;
  isEmpty?: boolean;
  height?: number;
  backgroundColor?: string;
}

const SCROLL_THRESHOLD = 8;
const DEFAULT_HEIGHT = 64;
const DEFAULT_BACKGROUND = "hsl(var(--background))";

export const ScrollEdgeIndicators: React.FC<ScrollEdgeIndicatorsProps> = ({
  scrollContainer,
  isEmpty = false,
  height = DEFAULT_HEIGHT,
  backgroundColor = DEFAULT_BACKGROUND,
}) => {
  const [hasMore, setHasMore] = useState(false);
  const [hasScrolledDown, setHasScrolledDown] = useState(false);
  const rafRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!scrollContainer || isEmpty) {
      setHasMore(false);
      setHasScrolledDown(false);
      return;
    }

    const check = () => {
      if (!scrollContainer) return;
      const { scrollTop, scrollHeight, clientHeight } = scrollContainer;
      const newHasMore = scrollHeight - scrollTop - clientHeight > SCROLL_THRESHOLD;
      const newHasScrolledDown = scrollTop > SCROLL_THRESHOLD;
      setHasMore((prev) => (prev !== newHasMore ? newHasMore : prev));
      setHasScrolledDown((prev) => (prev !== newHasScrolledDown ? newHasScrolledDown : prev));
    };

    const handleScroll = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(check);
    };

    check();
    scrollContainer.addEventListener("scroll", handleScroll, { passive: true });
    const resizeObserver = new ResizeObserver(check);
    resizeObserver.observe(scrollContainer);

    return () => {
      scrollContainer.removeEventListener("scroll", handleScroll);
      resizeObserver.disconnect();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [scrollContainer, isEmpty]);

  if (isEmpty) return null;

  return (
    <>
      {hasScrolledDown && (
        <div
          data-testid="top-content-indicator"
          className="pointer-events-none absolute inset-x-0 top-0 z-[90] transition-opacity duration-200"
          style={{ height: `${height}px` }}
          aria-hidden="true"
        >
          <div
            className="absolute inset-0"
            style={{ background: `linear-gradient(to bottom, ${backgroundColor}, transparent)` }}
          />
        </div>
      )}
      {hasMore && (
        <div
          data-testid="more-content-indicator"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[90] transition-opacity duration-200"
          style={{ height: `${height}px` }}
          aria-hidden="true"
        >
          <div
            className="absolute inset-0"
            style={{ background: `linear-gradient(to bottom, transparent, ${backgroundColor})` }}
          />
        </div>
      )}
    </>
  );
};
