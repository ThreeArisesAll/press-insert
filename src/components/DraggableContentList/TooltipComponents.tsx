/**
 * DraggableContentList Tooltip 组件模块
 *
 * 本模块包含内容项相关的 Tooltip 组件：
 * - ContentItemTooltip: 内容项的 Tooltip，支持文本截断
 * - ActionButtonTooltip: 操作按钮的 Tooltip，始终启用
 *
 * @module DraggableContentList/TooltipComponents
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
 * 内容项 Tooltip 组件
 *
 * 功能：
 * - 当 enabled 为 false 时，直接返回 children，不显示 Tooltip
 * - 当 content 为字符串时，进行智能截断后显示
 * - 当 content 为其他类型时，直接传递给 Tooltip
 *
 * 智能截断配置：
 * - maxLength: 最大字符数
 * - maxLines: 最大行数
 * - atWordBoundary: 在单词边界截断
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
      <Tooltip
        {...tooltipProps}
        content={<span className="content-item-tooltip-text">{truncatedContent}</span>}
      >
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
 * 操作按钮 Tooltip 组件
 *
 * 特性：
 * - 始终启用，不受全局 tooltip 设置影响
 * - 操作按钮是功能控件，应该始终提供 tooltip
 */
export const ActionButtonTooltip: React.FC<ActionButtonTooltipProps> = ({
  children,
  ...tooltipProps
}) => {
  return <Tooltip {...tooltipProps}>{children}</Tooltip>;
};
