import { useCallback, useLayoutEffect, useState } from "react";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "../utils/contentListLayout";

function getInitialViewportWidth(): number {
  return typeof window !== "undefined" && Number.isFinite(window.innerWidth) && window.innerWidth > 0 ?
      window.innerWidth
    : 800;
}

export function useContentListHeight() {
  const [contentListArea, setContentListArea] = useState<HTMLDivElement | null>(null);
  const [contentListHeight, setContentListHeight] = useState(MIN_CONTENT_LIST_HEIGHT);
  const [contentListWidth, setContentListWidth] = useState(getInitialViewportWidth);

  const contentListAreaRef = useCallback((node: HTMLDivElement | null) => {
    setContentListArea(node);
  }, []);

  useLayoutEffect(() => {
    if (!contentListArea) {
      setContentListHeight((currentHeight) =>
        currentHeight === MIN_CONTENT_LIST_HEIGHT ? currentHeight : MIN_CONTENT_LIST_HEIGHT,
      );
      setContentListWidth(getInitialViewportWidth());
      return;
    }

    const updateDimensions = () => {
      const style = window.getComputedStyle(contentListArea);
      const paddingTop = Number.parseFloat(style.paddingTop) || 0;
      const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
      const nextHeight = calculateContentListHeight(contentListArea.clientHeight, paddingTop, paddingBottom);
      setContentListHeight((currentHeight) => (currentHeight === nextHeight ? currentHeight : nextHeight));

      const measuredWidth = contentListArea.clientWidth > 0 ? contentListArea.clientWidth : getInitialViewportWidth();
      setContentListWidth((currentWidth) => (currentWidth === measuredWidth ? currentWidth : measuredWidth));
    };

    updateDimensions();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateDimensions);
      observer.observe(contentListArea);
      window.addEventListener("resize", updateDimensions);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", updateDimensions);
      };
    }

    window.addEventListener("resize", updateDimensions);
    return () => window.removeEventListener("resize", updateDimensions);
  }, [contentListArea]);

  return { contentListAreaRef, contentListHeight, contentListWidth };
}
