import React, { useMemo } from "react";
import { useI18n } from "../../i18n";
import { smartTruncate } from "../../utils/textTruncation";
import { ContentItemTooltip } from "./TooltipComponents";
import { ImagePreview } from "./ImagePreview";
import { VideoPreview } from "./VideoPreview";
import { AudioPreview } from "./AudioPreview";
import { UrlPreview } from "./UrlPreview";
import { TextPreview } from "./TextPreview";
import { CONTENT_ITEM_TOOLTIP_MAX_LENGTH, CONTENT_ITEM_TOOLTIP_MAX_LINES } from "./constants";
import { CONTENT_TYPE } from "../../constants/contentType";
import type { Content } from "../../types";

interface ContentPreviewProps {
  content: Content;
  isSelected: boolean;
  showContentItemTooltip: boolean;
}

export const ContentPreview: React.FC<ContentPreviewProps> = ({ content, isSelected, showContentItemTooltip }) => {
  const { t } = useI18n();

  const contentPreview = useMemo(() => {
    if (content.content_type === CONTENT_TYPE.TEXT) {
      return content.text_value || "";
    }
    if (content.content_type === CONTENT_TYPE.VIDEO) {
      return "";
    }
    if (content.content_type === CONTENT_TYPE.AUDIO) {
      return "";
    }
    if (content.content_type === CONTENT_TYPE.URL) {
      return content.url_value || "";
    }
    return t("contentItem.imagePrefix");
  }, [content, t]);

  const contentItemTooltipContent = useMemo(() => {
    const text =
      content.content_type === CONTENT_TYPE.TEXT || content.content_type === CONTENT_TYPE.URL ?
        contentPreview.trim()
      : (content.note_text || "").trim();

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
    () =>
      (content.content_type === CONTENT_TYPE.IMAGE && Boolean(content.image_path)) ||
      (content.content_type === CONTENT_TYPE.VIDEO && Boolean(content.video_path)) ||
      (content.content_type === CONTENT_TYPE.AUDIO && Boolean(content.audio_path)) ||
      content.content_type === CONTENT_TYPE.URL,
    [content.content_type, content.image_path, content.video_path, content.audio_path],
  );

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
        {content.content_type === CONTENT_TYPE.IMAGE ?
          <ImagePreview content={content} isSelected={isSelected} />
        : content.content_type === CONTENT_TYPE.VIDEO ?
          <VideoPreview content={content} isSelected={isSelected} />
        : content.content_type === CONTENT_TYPE.AUDIO ?
          <AudioPreview content={content} isSelected={isSelected} />
        : content.content_type === CONTENT_TYPE.URL ?
          <UrlPreview content={content} isSelected={isSelected} />
        : <TextPreview content={content} isSelected={isSelected} />}
      </div>
    </ContentItemTooltip>
  );
};
