/**
 * ContentList base content item component module
 *
 * This module contains the BaseContentItem component:
 * - Responsible for container styling and data attributes
 * - Merges default styles with custom styles
 *
 * @module ContentList/BaseContentItem
 */

import React, { useMemo } from "react";
import type { BaseContentItemProps, ContainerProps } from "./types";
import { BaseContentItemBody } from "./ContentItemBody";
import { ContentItemTooltip } from "./TooltipComponents";
import { Content } from "../../types";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";
import { smartTruncate } from "../../utils/textTruncation";
import { CONTENT_ITEM_TOOLTIP_MAX_LENGTH, CONTENT_ITEM_TOOLTIP_MAX_LINES } from "./constants";
import { isDesktopE2EMode } from "../../utils/desktopE2E";

const getDefaultContainerClassName = (isSelected: boolean, contentType: Content["content_type"]): string => {
  const base = "relative flex items-center rounded-l-xl rounded-r-none perfect-flat";
  const def = contentTypeRegistry.get(contentType);
  const borderColor = def?.borderColor ?? "tertiary";
  const typeBorder = `border-l-4 border-${borderColor}`;
  const surfaceState = isSelected ? "bg-secondary text-foreground" : "bg-surface";
  return `${base} ${typeBorder} ${surfaceState}`.trim();
};

const DEFAULT_ID_LABEL_CLASSNAME =
  "flex-shrink-0 flex items-center justify-center rounded-full font-mono text-[10px] px-2 py-1 perfect-flat bg-background min-w-[32px]";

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

  // Content item tooltip — anchored to the top-center of the entire card.
  // Calculation moved here from ContentPreview so the tooltip wraps the whole card
  // rather than just the preview area, ensuring it appears above the card's horizontal center.
  const def = contentTypeRegistry.get(content.content_type);
  const contentPreview = useMemo(() => contentTypeRegistry.getDisplayValue(content), [content]);
  const contentItemTooltipContent = useMemo(() => {
    // Show preview content for types with a display value field (Text, Url).
    // Other types fall back to note_text.
    const isTextLike = def?.displayValueField !== undefined;
    const text = isTextLike ? contentPreview.trim() : (content.note_text || "").trim();

    const truncatedText = smartTruncate(text, {
      maxLength: CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
      maxLines: CONTENT_ITEM_TOOLTIP_MAX_LINES,
    });

    if (!truncatedText) {
      return "";
    }

    const tags = content.tags?.map((t) => t.trim()).filter(Boolean);

    if (!tags || tags.length === 0) {
      return truncatedText;
    }

    return (
      <div className="content-item-tooltip-body">
        <span className="content-item-tooltip-text">{truncatedText}</span>
        <span className="content-item-tooltip-tags text-secondary">#{tags.join(" #")}</span>
      </div>
    );
  }, [content.content_type, contentPreview, content.note_text, content.tags]);

  const shouldShowCardTooltip =
    showContentItemTooltip &&
    (typeof contentItemTooltipContent === "string" ? contentItemTooltipContent.length > 0 : true);

  return (
    <ContentItemTooltip enabled={shouldShowCardTooltip} content={contentItemTooltipContent}>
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
        {isDesktopE2EMode() && (
          <button
            id={`desktop-e2e-insert-content-${content.id}`}
            type="button"
            className="sr-only"
            aria-label="Insert content for desktop E2E"
            onClick={(event) => {
              event.stopPropagation();
              void actions.onInsert(content.id);
            }}
          >
            Insert content
          </button>
        )}
        <BaseContentItemBody
          content={content}
          isSelected={isSelected}
          idLabelClassName={finalIdLabelClassName}
          actions={actions}
          isStarUpdating={isStarUpdating}
          aiEngineConfig={aiEngineConfig}
          showActionButtons={showActionButtons}
          starActionTargetContentIds={starActionTargetContentIds}
          resolveStarActionLabel={resolveStarActionLabel}
          onAiOverlayVisibilityChange={onAiOverlayVisibilityChange}
          onContextMenuOpen={onContextMenuOpen}
          contentSortMode={contentSortMode}
          swapSourceContentIds={swapSourceContentIds}
        />
      </div>
    </ContentItemTooltip>
  );
};
