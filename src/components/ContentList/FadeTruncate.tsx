import React, { useEffect, useMemo, useRef, useState } from "react";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";

interface FadeTruncateProps {
  text: string;
  className?: string;
  style?: React.CSSProperties;
  /** Maximum string length for JS safety truncation (no "..." appended). */
  maxLength?: number;
  /** When true (default), collapses all whitespace to single spaces (single-line mode). */
  singleLine?: boolean;
}

/** Shared gradient mask style — fades the right edge to indicate text truncation. */
export const FADE_MASK_STYLE: React.CSSProperties = {
  maskImage: "linear-gradient(to right, black 85%, transparent 100%)",
  WebkitMaskImage: "linear-gradient(to right, black 85%, transparent 100%)",
};

/**
 * Renders single-line text that gracefully truncates with a gradient fade mask
 * instead of an ellipsis ("..."). Uses ResizeObserver to detect when the
 * rendered text overflows its container and conditionally applies the mask.
 *
 * Replaces the combination of `smartTruncate` + CSS `truncate` (ellipsis)
 * with a cleaner visual that matches the existing TextPreview note pattern.
 */
export const FadeTruncate: React.FC<FadeTruncateProps> = ({
  text,
  className,
  style,
  maxLength = CONTENT_PREVIEW_MAX_LENGTH,
  singleLine = true,
}) => {
  const ref = useRef<HTMLParagraphElement>(null);
  const [isTruncated, setIsTruncated] = useState(false);

  const displayText = useMemo(() => {
    let result = text;
    if (singleLine) {
      result = result.replace(/\s+/g, " ").trim();
    }
    if (result.length > maxLength) {
      result = result.slice(0, maxLength);
    }
    return result;
  }, [text, singleLine, maxLength]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const checkOverflow = () => {
      setIsTruncated(el.scrollWidth > el.clientWidth);
    };

    checkOverflow();

    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(checkOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [displayText]);

  return (
    <p
      ref={ref}
      className={className}
      style={{ overflow: "hidden", whiteSpace: "nowrap", ...style, ...(isTruncated ? FADE_MASK_STYLE : undefined) }}
    >
      {displayText}
    </p>
  );
};
