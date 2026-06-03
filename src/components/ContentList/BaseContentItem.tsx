/**
 * ContentList 基础内容项组件模块
 *
 * 本模块包含 BaseContentItem 组件：
 * - 负责容器样式和 data 属性
 * - 合并默认样式与自定义样式
 *
 * @module ContentList/BaseContentItem
 */

import React from "react";
import type { BaseContentItemProps, ContainerProps } from "./types";
import { BaseContentItemBody } from "./ContentItemBody";
import { Content } from "../../types";

const getDefaultContainerClassName = (isSelected: boolean, contentType: Content["content_type"]): string => {
  const base = "relative flex items-center rounded-l-lg rounded-r-none perfect-flat";
  const typeBorder =
    contentType === "text" ? "border-l-4 border-primary"
    : contentType === "image" ? "border-l-4 border-tertiary"
    : contentType === "video" ? "border-l-4 border-tertiary"
    : contentType === "audio" ? "border-l-4 border-tertiary"
    : "border-l-4 border-tertiary";
  const surfaceState = isSelected ? "bg-secondary text-foreground" : "bg-surface";
  return `${base} ${typeBorder} ${surfaceState}`.trim();
};

const getDefaultIdLabelClassName = (): string => {
  const base = "flex-shrink-0 flex items-center justify-center rounded-md text-sm font-semibold px-2 py-1 perfect-flat";
  return `${base} bg-background`;
};

/**
 * BaseContentItem 组件
 *
 * 职责：
 * 1. 应用容器样式（选中状态、内容类型边框、背景色）
 * 2. 合并默认类名与自定义类名
 * 3. 添加 data 属性用于测试和样式控制
 * 4. 渲染 BaseContentItemBody（实际内容渲染）
 */
export const BaseContentItem: React.FC<BaseContentItemProps> = ({
  content,
  config,
  actions,
  isStarUpdating = false,
  showContentItemTooltip,
  aiEngineConfig,
  showActionButtons = true,
  starActionTargetContentIds,
  resolveStarActionLabel,
  onAiOverlayVisibilityChange,
  onContextMenuOpen,
  contentSortMode,
  swapSourceContentIds,
  isSwapSourceStarred,
  starredCount,
  nonStarredCount,
}) => {
  const { isSelected, containerClassName, idLabelClassName, style, containerProps = {} } = config;

  // Merge default and custom class names
  const finalContainerClassName = [getDefaultContainerClassName(isSelected, content.content_type), containerClassName]
    .filter(Boolean)
    .join(" ");

  const finalIdLabelClassName = [getDefaultIdLabelClassName(), idLabelClassName].filter(Boolean).join(" ");

  // Separate ref and other props
  const { ref, ...restContainerProps } = (containerProps || {}) as ContainerProps & { ref?: React.Ref<HTMLDivElement> };

  return (
    <div
      ref={ref}
      style={style}
      className={finalContainerClassName}
      data-content-id={content.id}
      data-is-starred={content.is_starred}
      data-selected={isSelected}
      {...restContainerProps}
    >
      <BaseContentItemBody
        content={content}
        isSelected={isSelected}
        idLabelClassName={finalIdLabelClassName}
        actions={actions}
        isStarUpdating={isStarUpdating}
        showContentItemTooltip={showContentItemTooltip}
        aiEngineConfig={aiEngineConfig}
        showActionButtons={showActionButtons}
        starActionTargetContentIds={starActionTargetContentIds}
        resolveStarActionLabel={resolveStarActionLabel}
        onAiOverlayVisibilityChange={onAiOverlayVisibilityChange}
        onContextMenuOpen={onContextMenuOpen}
        contentSortMode={contentSortMode}
        swapSourceContentIds={swapSourceContentIds}
        isSwapSourceStarred={isSwapSourceStarred}
        starredCount={starredCount}
        nonStarredCount={nonStarredCount}
      />
    </div>
  );
};
