import React from "react";
import { FadeTruncate } from "./FadeTruncate";

interface ContentMetaLinesProps {
  noteText: string;
  rapidAlias?: string | null;
  isSelected: boolean;
}

export const ContentMetaLines: React.FC<ContentMetaLinesProps> = ({ noteText, rapidAlias, isSelected }) => {
  const noteClassName = `text-[10px] min-w-0 ${isSelected ? "text-foreground" : "text-secondary"}`.trim();
  const aliasClassName = `text-[10px] min-w-0 ${isSelected ? "text-foreground/60" : "text-secondary/60"}`.trim();

  const hasNote = noteText.trim().length > 0;
  const hasAlias = Boolean(rapidAlias?.trim());

  if (!hasNote && !hasAlias) return null;

  return (
    <>
      {hasNote && <FadeTruncate text={noteText} className={noteClassName} />}
      {hasAlias && <FadeTruncate text={rapidAlias!.trim()} className={aliasClassName} />}
    </>
  );
};
