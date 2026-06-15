/**
 * ContentList Tooltip components module
 *
 * This module contains Tooltip components related to content items:
 * - ContentItemTooltip: Tooltip for content items, supports text truncation
 * - ActionButtonTooltip: Tooltip for action buttons, always enabled
 *
 * @module ContentList/TooltipComponents
 */

import React from "react";
import { Tooltip } from "../Tooltip";
import { smartTruncate } from "../../utils/textTruncation";
import type { ContentItemTooltipProps, ActionButtonTooltipProps } from "./types";
import { CONTENT_ITEM_TOOLTIP_MAX_LENGTH, CONTENT_ITEM_TOOLTIP_MAX_LINES } from "./constants";

// ============================================================
// ContentItemTooltip
// ============================================================

/**
 * Content item Tooltip component
 *
 * Features:
 * - When enabled is false, returns children directly without showing Tooltip
 * - When content is a string, performs smart truncation before display
 * - When content is other types, passes directly to Tooltip
 *
 * Smart truncation configuration:
 * - maxLength: Maximum character count
 * - maxLines: Maximum line count
 * - atWordBoundary: Truncate at word boundaries
 */
export const ContentItemTooltip: React.FC<ContentItemTooltipProps> = ({
  enabled,
  children,
  content,
  ...tooltipProps
}) => {
  if (!enabled) {
    return children;
  }

  if (typeof content === "string") {
    const normalizedContent = content.trim();
    if (!normalizedContent) {
      return children;
    }

    const truncatedContent = smartTruncate(normalizedContent, {
      maxLength: CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
      maxLines: CONTENT_ITEM_TOOLTIP_MAX_LINES,
      atWordBoundary: true,
    });

    return (
      <Tooltip {...tooltipProps} content={<span className="content-item-tooltip-text">{truncatedContent}</span>}>
        {children}
      </Tooltip>
    );
  }

  return (
    <Tooltip {...tooltipProps} content={content}>
      {children}
    </Tooltip>
  );
};

// ============================================================
// ActionButtonTooltip
// ============================================================

/**
 * Action button Tooltip component
 *
 * Features:
 * - Always enabled, not affected by global tooltip settings
 * - Action buttons are functional controls and should always provide tooltips
 */
export const ActionButtonTooltip: React.FC<ActionButtonTooltipProps> = ({ children, ...tooltipProps }) => {
  return <Tooltip {...tooltipProps}>{children}</Tooltip>;
};
