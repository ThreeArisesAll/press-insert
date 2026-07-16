import React, { useMemo } from "react";
import { truncateNoteText } from "../../utils/textTruncation";
import { FadeTruncate, FADE_MASK_STYLE } from "./FadeTruncate";
import type { Content } from "../../types";

interface TextPreviewProps {
  content: Content;
  isSelected: boolean;
}

export const TextPreview: React.FC<TextPreviewProps> = ({ content, isSelected }) => {
  const previewTextClassName = `text-xs min-w-0 ${isSelected ? "text-background" : ""}`.trim();

  const noteDisplay = useMemo(() => truncateNoteText(content.note_text || ""), [content.note_text]);

  return (
    <div className="flex items-center justify-between gap-2 min-w-0">
      <FadeTruncate
        text={content.text_value || ""}
        className={previewTextClassName}
        style={{ lineHeight: "1.25rem" }}
      />
      {content.note_text && noteDisplay.text ?
        <span
          className={`text-xs shrink-0 text-right ${isSelected ? "text-foreground" : "text-secondary"}`}
          style={noteDisplay.truncated ? FADE_MASK_STYLE : undefined}
        >
          {noteDisplay.text}
        </span>
      : null}
    </div>
  );
};
