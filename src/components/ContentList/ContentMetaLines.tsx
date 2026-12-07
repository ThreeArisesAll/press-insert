import React from "react";
import type { Content } from "../../types";
import { FadeTruncate } from "./FadeTruncate";
import { RapidAliasInlineEditor } from "./RapidAliasInlineEditor";

interface ContentMetaLinesProps {
  noteText: string;
  rapidAlias?: string | null;
  isSelected: boolean;
  content?: Content;
}

export const ContentMetaLines: React.FC<ContentMetaLinesProps> = ({ noteText, rapidAlias, isSelected, content }) => {
  const noteClassName = `text-[11px] min-w-0 ${isSelected ? "text-foreground" : "text-secondary"}`.trim();
  const aliasClassName = `text-[11px] min-w-0 ${isSelected ? "text-foreground/75" : "text-secondary/75"}`.trim();

  const hasNote = noteText.trim().length > 0;
  const hasAlias = Boolean(rapidAlias?.trim());

  if (!hasNote && !hasAlias && !content) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
      {hasNote && <FadeTruncate text={noteText} className={noteClassName} />}
      {content ?
        <RapidAliasInlineEditor content={content} isSelected={isSelected} />
      : hasAlias ?
        <FadeTruncate text={rapidAlias!.trim()} className={aliasClassName} />
      : null}
    </div>
  );
};
