import React from "react";
import { formatFileSize } from "../../utils/filePreview";
import { FadeTruncate } from "./FadeTruncate";

interface FileInfoTextProps {
  fileName: string;
  extension: string;
  fileSize: number | null;
  noteText: string;
  isSelected: boolean;
}

export const FileInfoText: React.FC<FileInfoTextProps> = ({ fileName, extension, fileSize, noteText, isSelected }) => {
  const fileInfoColorClass = isSelected ? "text-background" : "text-foreground";
  const noteTextClassName = `mt-1 text-xs min-w-0 ${isSelected ? "text-foreground" : "text-secondary"}`.trim();

  return (
    <div className="min-w-0 flex-1">
      <FadeTruncate text={fileName} className={`text-xs ${fileInfoColorClass}`} />
      <div className={`flex items-center mt-1 gap-2 text-[10px] ${fileInfoColorClass}`}>
        {extension && <span className="uppercase">{extension}</span>}
        {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
      </div>
      {noteText.trim() && <FadeTruncate text={noteText} className={noteTextClassName} />}
    </div>
  );
};
