import React from "react";
import { FadeTruncate } from "./FadeTruncate";
import { ContentMetaLines } from "./ContentMetaLines";
import type { Content } from "../../types";

interface TextPreviewProps {
  content: Content;
  isSelected: boolean;
}

export const TextPreview: React.FC<TextPreviewProps> = ({ content, isSelected }) => {
  const previewTextClassName = `text-xs min-w-0 ${isSelected ? "text-background" : ""}`.trim();

  return (
    <div className="flex flex-col justify-center gap-0.5 min-w-0">
      <FadeTruncate
        text={content.text_value || ""}
        className={previewTextClassName}
        style={{ lineHeight: "1.25rem" }}
      />
      <ContentMetaLines noteText={content.note_text || ""} rapidAlias={content.rapid_alias} isSelected={isSelected} />
    </div>
  );
};
