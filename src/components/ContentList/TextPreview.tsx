import React, { useMemo } from "react";
import { useI18n } from "../../i18n";
import { smartTruncate, truncateNoteText } from "../../utils/textTruncation";
import { CONTENT_TYPE } from "../../constants/contentType";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { Content } from "../../types";

interface TextPreviewProps {
  content: Content;
  isSelected: boolean;
}

export const TextPreview: React.FC<TextPreviewProps> = ({ content, isSelected }) => {
  const { t } = useI18n();

  const previewTextClassName = `text-xs font-medium truncate min-w-0 ${isSelected ? "text-background" : ""}`.trim();

  const contentPreview = useMemo(() => {
    if (content.content_type === CONTENT_TYPE.TEXT) {
      return content.text_value || "";
    }
    return "";
  }, [content.content_type, content.text_value]);

  const truncatedPreview = useMemo(
    () => smartTruncate(contentPreview, { maxLength: CONTENT_PREVIEW_MAX_LENGTH, maxLines: 1, atWordBoundary: true }),
    [contentPreview],
  );

  const noteDisplay = useMemo(() => truncateNoteText(content.note_text || ""), [content.note_text]);

  return (
    <div className="flex items-center justify-between gap-2 min-w-0">
      <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
        {truncatedPreview}
      </p>
      {content.note_text && noteDisplay.text ?
        <span
          className={`text-xs font-medium shrink-0 text-right ${isSelected ? "text-foreground" : "text-secondary"}`}
          style={
            noteDisplay.truncated ?
              {
                maskImage: "linear-gradient(to right, black 85%, transparent 100%)",
                WebkitMaskImage: "linear-gradient(to right, black 85%, transparent 100%)",
              }
            : undefined
          }
        >
          {noteDisplay.text}
        </span>
      : null}
    </div>
  );
};
