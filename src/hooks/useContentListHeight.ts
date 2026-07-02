import { useCallback, useLayoutEffect, useState } from "react";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "../utils/contentListLayout";

export function useContentListHeight() {
  const [contentListArea, setContentListArea] = useState<HTMLDivElement | null>(null);
  const [contentListHeight, setContentListHeight] = useState(MIN_CONTENT_LIST_HEIGHT);

  const contentListAreaRef = useCallback((node: HTMLDivElement | null) => {
    setContentListArea(node);
  }, []);

  useLayoutEffect(() => {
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
  }, [contentListArea]);

  return { contentListAreaRef, contentListHeight };
}
