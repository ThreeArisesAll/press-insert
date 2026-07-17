/**
 * ContentList base content item component module
 *
 * This module contains the BaseContentItem component:
 * - Responsible for container styling and data attributes
 * - Merges default styles with custom styles
 *
 * @module ContentList/BaseContentItem
 */

import React from "react";
import type { BaseContentItemProps, ContainerProps } from "./types";
import { BaseContentItemBody } from "./ContentItemBody";
import { Content } from "../../types";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";

const getDefaultContainerClassName = (isSelected: boolean, contentType: Content["content_type"]): string => {
  const base = "relative flex items-center rounded-l-xl rounded-r-none perfect-flat";
  const def = contentTypeRegistry.get(contentType);
  const borderColor = def?.borderColor ?? "tertiary";
  const typeBorder = `border-l-4 border-${borderColor}`;
  const surfaceState = isSelected ? "bg-secondary text-foreground" : "bg-surface";
  return `${base} ${typeBorder} ${surfaceState}`.trim();
};

const DEFAULT_ID_LABEL_CLASSNAME =
  "flex-shrink-0 flex items-center justify-center rounded-sm text-xs font-semibold px-2 py-1 perfect-flat bg-background";

/**
 * BaseContentItem component
 *
 * Responsibilities:
 * 1. Apply container styling (selection state, content type border, background color)
 * 2. Merge default and custom class names
 * 3. Add data attributes for testing and style control
 * 4. Render BaseContentItemBody (actual content rendering)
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
}) => {
  const { isSelected, containerClassName, idLabelClassName, style, containerProps = {} } = config;

  // ponytail: disables hover bg + click in non-manual sort during swap (see index.css).
  const swapClickDisabled = contentSortMode !== "manual" && swapSourceContentIds.length > 0;

  // Merge default and custom class names
  const finalContainerClassName = [getDefaultContainerClassName(isSelected, content.content_type), containerClassName]
    .filter(Boolean)
    .join(" ");

  const finalIdLabelClassName = [DEFAULT_ID_LABEL_CLASSNAME, idLabelClassName].filter(Boolean).join(" ");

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
      data-swap-disabled={swapClickDisabled}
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
      />
    </div>
  );
};
