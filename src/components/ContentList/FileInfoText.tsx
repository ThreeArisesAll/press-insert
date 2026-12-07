import React from "react";
import type { Content } from "../../types";
import { formatFileSize } from "../../utils/filePreview";
import { FadeTruncate } from "./FadeTruncate";
import { ContentMetaLines } from "./ContentMetaLines";

interface FileInfoTextProps {
  fileName: string;
  extension: string;
  fileSize: number | null;
  noteText: string;
  rapidAlias?: string | null;
  isSelected: boolean;
  content?: Content;
}

export const FileInfoText: React.FC<FileInfoTextProps> = ({
  fileName,
  extension,
  fileSize,
  noteText,
  rapidAlias,
  isSelected,
  content,
}) => {
  const fileInfoColorClass = isSelected ? "text-background" : "text-foreground";

  return (
    <div className="min-w-0 flex-1 space-y-0.5">
      <FadeTruncate text={fileName} className={`text-xs ${fileInfoColorClass}`} />
      <div
        className={`flex items-center gap-1.5 text-[10px] ${isSelected ? "text-background/60" : "text-foreground-variant"}`}
      >
        {extension && <span className="uppercase">{extension}</span>}
        {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
      </div>
      <ContentMetaLines noteText={noteText} rapidAlias={rapidAlias} isSelected={isSelected} content={content} />
    </div>
  );
};
