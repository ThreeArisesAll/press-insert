import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import { formatFileSize, getFileExtension } from "../../utils/filePreview";
import { smartTruncate } from "../../utils/textTruncation";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { Content } from "../../types";

interface GenericFilePreviewProps {
  content: Content;
  isSelected: boolean;
}

export const GenericFilePreview: React.FC<GenericFilePreviewProps> = ({ content, isSelected }) => {
  const { t } = useI18n();

  const noteTextClassName = `text-xs font-medium truncate min-w-0 ${
    isSelected ? "text-foreground" : "text-secondary"
  }`.trim();

  const noteTextPreview = React.useMemo(
    () =>
      smartTruncate(content.note_text || "", {
        maxLength: CONTENT_PREVIEW_MAX_LENGTH,
        maxLines: 1,
        atWordBoundary: true,
      }),
    [content.note_text],
  );

  const filePath = content.file_path || "";
  const fileName = filePath.split("/").pop() || filePath;
  const extension = getFileExtension(filePath);

  const [fileSize, setFileSize] = useState<number | null>(null);

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    invoke<{ size: number }>("get_file_info", { input: { file_path: filePath } })
      .then((info) => {
        if (!cancelled) setFileSize(info.size);
      })
      .catch(() => {
        // File may not exist — graceful degradation
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const handleOpenFile = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!filePath) return;
    try {
      const { open } = await import("@tauri-apps/plugin-shell");
      await open(filePath);
    } catch (error) {
      console.error("Failed to open file:", error);
    }
  };

  return (
    <div className="flex items-center gap-3 h-full">
      <DefaultThumbnail
        contentType={CONTENT_TYPE.FILE}
        className="h-full aspect-square rounded-[8px] flex-shrink-0"
        iconClassName="h-8 w-8"
      />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={handleOpenFile}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="text-left w-full"
        >
          <p className={`text-sm font-medium truncate ${isSelected ? "text-foreground" : "text-foreground"}`}>
            {fileName}
          </p>
          <div className="flex items-center gap-2 text-xs text-foreground-variant">
            {extension && <span className="uppercase">{extension}</span>}
            {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
          </div>
        </button>
        {noteTextPreview && (
          <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
            {noteTextPreview}
          </p>
        )}
      </div>
    </div>
  );
};
