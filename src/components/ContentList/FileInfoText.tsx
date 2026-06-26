import React, { useMemo } from "react";
import { formatFileSize } from "../../utils/filePreview";
import { smartTruncate } from "../../utils/textTruncation";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";

interface FileInfoTextProps {
  fileName: string;
  extension: string;
  fileSize: number | null;
  noteText: string;
  isSelected: boolean;
}

export const FileInfoText: React.FC<FileInfoTextProps> = ({ fileName, extension, fileSize, noteText, isSelected }) => {
  const fileInfoColorClass = isSelected ? "text-background" : "text-foreground";
  const noteTextClassName = `mt-1 text-xs truncate min-w-0 ${isSelected ? "text-foreground" : "text-secondary"}`.trim();

  const noteTextPreview = useMemo(
    () => smartTruncate(noteText || "", { maxLength: CONTENT_PREVIEW_MAX_LENGTH, maxLines: 1, atWordBoundary: true }),
    [noteText],
  );

  return (
    <div className="min-w-0 flex-1">
      <p className={`text-sm truncate ${fileInfoColorClass}`}>{fileName}</p>
      <div className={`flex items-center mt-1 gap-2 text-[10px] ${fileInfoColorClass}`}>
        {extension && <span className="uppercase">{extension}</span>}
        {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
      </div>
      {noteTextPreview && <p className={noteTextClassName}>{noteTextPreview}</p>}
    </div>
  );
};
