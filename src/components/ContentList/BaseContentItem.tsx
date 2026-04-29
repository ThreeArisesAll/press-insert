/**
 * ContentList 基础内容项组件模块
 *
 * 本模块包含 BaseContentItem 组件：
 * - 负责容器样式和 data 属性
 * - 合并默认样式与自定义样式
 * - 分离 ref 与其他 props
 *
 * @module ContentList/BaseContentItem
 */

import React from "react";
import type { BaseContentItemProps } from "./types";
import { BaseContentItemBody } from "./ContentItemBody";
import { getDefaultContainerClassName, getDefaultIdLabelClassName } from "./dragUtils";

/**
 * BaseContentItem 组件
 *
 * 职责：
 * 1. 应用容器样式（选中状态、内容类型边框、背景色）
 * 2. 合并默认类名与自定义类名
 * 3. 添加 data 属性用于测试和样式控制
 * 4. 分离 ref（用于拖拽连接点）和普通 props
 * 5. 渲染 BaseContentItemBody（实际内容渲染）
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
}) => {
  const { isSelected, containerClassName, idLabelClassName, style, containerProps = {} } = config;

  // Merge default and custom class names
  const finalContainerClassName = [
    getDefaultContainerClassName(isSelected, content.content_type),
    containerClassName,
  ]
    .filter(Boolean)
    .join(" ");

  const finalIdLabelClassName = [getDefaultIdLabelClassName(), idLabelClassName]
    .filter(Boolean)
    .join(" ");

  // Separate ref and other props (ref needs special handling for useSortable)
  const { ref, ...restContainerProps } = containerProps || {};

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
      />
    </div>
  );
};
