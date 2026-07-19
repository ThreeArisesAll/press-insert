/**
 * ContentList Tooltip components module
 *
 * This module contains Tooltip components related to content items:
 * - ContentItemTooltip: Custom tooltip for content cards (not Radix-based)
 *
 * Why custom instead of Radix?
 * The card-level tooltip wraps the entire card, which contains inner buttons
 * that also have Radix Tooltips (e.g. refresh thumbnail). Nesting Radix
 * Tooltips causes an unrecoverable state bug: the outer trigger's
 * `hasPointerMoveOpenedRef` is never reset when the pointer leaves the inner
 * trigger (React's onPointerLeave does not bubble to ancestors when
 * relatedTarget is inside the ancestor). This makes the outer tooltip unable
 * to reopen after being closed by the inner tooltip's `tooltip.open` event.
 *
 * The custom implementation uses onMouseEnter/onMouseLeave + Portal, which is
 * completely independent of Radix's event system, eliminating the nesting
 * conflict.
 *
 * @module ContentList/TooltipComponents
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { smartTruncate } from "../../utils/textTruncation";
import type { ContentItemTooltipProps } from "./types";
import { CONTENT_ITEM_TOOLTIP_MAX_LENGTH, CONTENT_ITEM_TOOLTIP_MAX_LINES } from "./constants";

const TOOLTIP_DELAY = 200;
const TOOLTIP_OFFSET = 10;

/**
 * Content item Tooltip component (custom implementation)
 *
 * Features:
 * - When enabled is false, returns children directly without showing tooltip
 * - When content is a string, performs smart truncation before display
 * - When content is other types, passes directly to tooltip
 * - Uses Portal to render tooltip content at document.body
 * - Positioned relative to the child element's bounding rect (top-center)
 * - Closes on scroll, unmount, or pointer leave
 * - pointer-events: none via .tooltip CSS class (does not intercept events)
 */
export const ContentItemTooltip: React.FC<ContentItemTooltipProps> = ({ enabled, children, content }) => {
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const targetRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef(0);

  const showTooltip = useCallback(() => {
    const el = targetRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPosition({ top: rect.top, left: rect.left + rect.width / 2 });
    }
    setVisible(true);
  }, []);

  const handleMouseEnter = useCallback(() => {
    if (!enabled) return;
    timerRef.current = window.setTimeout(showTooltip, TOOLTIP_DELAY);
  }, [enabled, showTooltip]);

  const handleMouseLeave = useCallback(() => {
    window.clearTimeout(timerRef.current);
    setVisible(false);
  }, []);

  // Clear timer on unmount
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  // Close tooltip when disabled changes to false
  useEffect(() => {
    if (!enabled) {
      window.clearTimeout(timerRef.current);
      setVisible(false);
    }
  }, [enabled]);

  // Close tooltip on scroll (like Radix does)
  useEffect(() => {
    if (!visible) return;
    const handleScroll = () => setVisible(false);
    window.addEventListener("scroll", handleScroll, { capture: true });
    return () => window.removeEventListener("scroll", handleScroll, { capture: true });
  }, [visible]);

  if (!enabled) {
    return children;
  }

  // Resolve tooltip content (smart truncation for strings)
  let tooltipContent: React.ReactNode = null;
  if (typeof content === "string") {
    const normalized = content.trim();
    if (normalized) {
      tooltipContent = (
        <span className="content-item-tooltip-text">
          {smartTruncate(normalized, {
            maxLength: CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
            maxLines: CONTENT_ITEM_TOOLTIP_MAX_LINES,
          })}
        </span>
      );
    }
  } else {
    tooltipContent = content;
  }

  // If no content to show, return children without tooltip
  if (!tooltipContent) {
    return children;
  }

  // Clone the child element to attach ref and mouse event handlers,
  // composing with any existing handlers the child already has.
  const child = children as React.ReactElement<{
    ref?: React.Ref<HTMLElement>;
    onMouseEnter?: (e: React.MouseEvent) => void;
    onMouseLeave?: (e: React.MouseEvent) => void;
  }>;
  const childProps = child.props;
  const existingRef = childProps.ref;
  const existingOnMouseEnter = childProps.onMouseEnter;
  const existingOnMouseLeave = childProps.onMouseLeave;

  return (
    <>
      {React.cloneElement(child, {
        ref: (el: HTMLElement | null) => {
          targetRef.current = el;
          if (typeof existingRef === "function") {
            existingRef(el);
          } else if (existingRef) {
            (existingRef as React.MutableRefObject<HTMLElement | null>).current = el;
          }
        },
        onMouseEnter: (e: React.MouseEvent) => {
          existingOnMouseEnter?.(e);
          handleMouseEnter();
        },
        onMouseLeave: (e: React.MouseEvent) => {
          existingOnMouseLeave?.(e);
          handleMouseLeave();
        },
      })}
      {visible &&
        createPortal(
          <div
            className="tooltip perfect-flat"
            style={{
              position: "fixed",
              top: position.top - TOOLTIP_OFFSET,
              left: position.left,
              transform: "translate(-50%, -100%)",
            }}
          >
            {tooltipContent}
          </div>,
          document.body,
        )}
    </>
  );
};
