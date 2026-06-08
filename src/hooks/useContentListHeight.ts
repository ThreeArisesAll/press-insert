import { useLayoutEffect, useRef, useState } from "react";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "../utils/contentListLayout";

/**
 * Observes the content list area element and reports its usable height.
 * Automatically updates on resize via ResizeObserver.
 */
export function useContentListHeight() {
  const contentListAreaRef = useRef<HTMLDivElement | null>(null);
  const [contentListHeight, setContentListHeight] = useState(MIN_CONTENT_LIST_HEIGHT);

  useLayoutEffect(() => {
    const contentListArea = contentListAreaRef.current;
    if (!contentListArea) {
      setContentListHeight((currentHeight) =>
        currentHeight === MIN_CONTENT_LIST_HEIGHT ? currentHeight : MIN_CONTENT_LIST_HEIGHT,
      );
      return;
    }

    const updateHeight = () => {
      const style = window.getComputedStyle(contentListArea);
      const paddingTop = Number.parseFloat(style.paddingTop) || 0;
      const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
      const nextHeight = calculateContentListHeight(
        contentListArea.clientHeight,
        paddingTop,
        paddingBottom,
        MIN_CONTENT_LIST_HEIGHT,
      );
      setContentListHeight((currentHeight) => (currentHeight === nextHeight ? currentHeight : nextHeight));
    };

    updateHeight();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateHeight);
      observer.observe(contentListArea);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateHeight);
    return () => window.removeEventListener("resize", updateHeight);
  }, []);

  return { contentListAreaRef, contentListHeight };
}
