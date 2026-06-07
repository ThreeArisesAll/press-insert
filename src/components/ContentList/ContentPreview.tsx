import React, { useMemo } from "react";
import { useI18n } from "../../i18n";
import { smartTruncate } from "../../utils/textTruncation";
import { ContentItemTooltip } from "./TooltipComponents";
import { CONTENT_ITEM_TOOLTIP_MAX_LENGTH, CONTENT_ITEM_TOOLTIP_MAX_LINES } from "./constants";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";
import type { Content } from "../../types";

interface ContentPreviewProps {
  content: Content;
  isSelected: boolean;
  showContentItemTooltip: boolean;
}

export const ContentPreview: React.FC<ContentPreviewProps> = ({ content, isSelected, showContentItemTooltip }) => {
  const { t } = useI18n();
  const def = contentTypeRegistry.get(content.content_type);

  const contentPreview = useMemo(() => {
    return contentTypeRegistry.getDisplayValue(content);
  }, [content]);

  const contentItemTooltipContent = useMemo(() => {
    // Show preview content for types with a display value field (Text, Url).
    // Other types fall back to note_text.
    const isTextLike = def?.displayValueField !== undefined;
    const text = isTextLike ? contentPreview.trim() : (content.note_text || "").trim();

    const truncatedText = smartTruncate(text, {
      maxLength: CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
      maxLines: CONTENT_ITEM_TOOLTIP_MAX_LINES,
      atWordBoundary: true,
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

  const hasFullHeightMediaPreview = useMemo(
    () => contentTypeRegistry.hasFullHeightPreview(content),
    [content.content_type, content.image_path, content.video_path, content.audio_path],
  );

  // Resolve preview component — fall back to TextPreview for unknown types
  const PreviewComponent = def?.PreviewComponent;

  return (
    <ContentItemTooltip
      enabled={shouldShowCardTooltip}
      content={contentItemTooltipContent}
      wrapperClassName={`flex-1 min-w-0 ${hasFullHeightMediaPreview ? "h-full" : ""}`.trim()}
      wrapperStyle={{ display: "block" }}
      triggerAnchor="wrapper"
      anchorSelector="[data-content-id]"
    >
      <div className={`flex-1 min-w-0 ${hasFullHeightMediaPreview ? "h-full" : ""}`.trim()}>
        {PreviewComponent ?
          <PreviewComponent content={content} isSelected={isSelected} />
        : <div>{t("contentItem.imagePrefix")}</div>}
      </div>
    </ContentItemTooltip>
  );
};
