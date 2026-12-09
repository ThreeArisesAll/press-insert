import React, { useMemo } from "react";
import { useI18n } from "../../i18n";
import { FadeTruncate } from "./FadeTruncate";
import { ContentMetaLines } from "./ContentMetaLines";
import { RapidAliasInlineEditor } from "./RapidAliasInlineEditor";
import { detectColorSwatch } from "../../utils/colorSwatch";
import type { Content } from "../../types";

interface TextPreviewProps {
  content: Content;
  isSelected: boolean;
}

export const TextPreview: React.FC<TextPreviewProps> = ({ content, isSelected }) => {
  const { t } = useI18n();
  const previewTextClassName = `text-xs min-w-0 ${isSelected ? "text-background" : ""}`.trim();
  const colorSwatch = useMemo(() => detectColorSwatch(content.text_value), [content.text_value]);
  const hasNoteOrAlias = Boolean(content.note_text?.trim() || content.rapid_alias?.trim());

  if (colorSwatch) {
    return (
      <div className="flex flex-col justify-center gap-1 min-w-0">
        <div className="flex items-center justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              data-testid="color-swatch-square"
              aria-label={t("contentItem.colorSwatchLabel", { hex: colorSwatch.canonicalHex })}
              className="w-8 h-6 rounded-none border border-border/50 flex-shrink-0"
              style={{ backgroundColor: colorSwatch.cssColor }}
            />
            <div className="flex flex-col min-w-0">
              <span
                className={`font-mono text-xs font-semibold leading-tight truncate ${
                  isSelected ? "text-background" : "text-foreground"
                }`}
              >
                {colorSwatch.canonicalHex}
              </span>
              <span
                className={`font-mono text-[11px] leading-tight truncate ${
                  isSelected ? "text-background/85" : "text-foreground-variant"
                }`}
              >
                {colorSwatch.detailSpec}
              </span>
            </div>
          </div>
          {!hasNoteOrAlias && (
            <div className="flex-shrink-0">
              <RapidAliasInlineEditor content={content} isSelected={isSelected} />
            </div>
          )}
        </div>
        {hasNoteOrAlias && (
          <ContentMetaLines
            noteText={content.note_text || ""}
            rapidAlias={content.rapid_alias}
            isSelected={isSelected}
            content={content}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col justify-center gap-0.5 min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <FadeTruncate
          text={content.text_value || ""}
          className={`flex-1 ${previewTextClassName}`}
          style={{ lineHeight: "1.5rem" }}
        />
        {!hasNoteOrAlias && (
          <div className="flex-shrink-0">
            <RapidAliasInlineEditor content={content} isSelected={isSelected} />
          </div>
        )}
      </div>
      {hasNoteOrAlias && (
        <ContentMetaLines
          noteText={content.note_text || ""}
          rapidAlias={content.rapid_alias}
          isSelected={isSelected}
          content={content}
        />
      )}
    </div>
  );
};
