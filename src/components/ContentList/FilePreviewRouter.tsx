import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import type { Content } from "../../types";
import { DefaultThumbnail } from "../DefaultThumbnail";
import { CONTENT_TYPE } from "../../constants/contentType";
import { getPreviewCategory } from "../../utils/filePreview";
import { smartTruncate } from "../../utils/textTruncation";
import { ImagePreview } from "./ImagePreview";
import { VideoPreview } from "./VideoPreview";
import { AudioPreview } from "./AudioPreview";
import { GenericFilePreview } from "./GenericFilePreview";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";

interface FilePreviewRouterProps {
  content: Content;
  isSelected: boolean;
}

/**
 * Routes file preview rendering based on the file's extension/MIME type.
 *
 * Delegates to image/video/audio-specific previews or falls back
 * to a generic file preview.
 */
export const FilePreviewRouter: React.FC<FilePreviewRouterProps> = ({ content, isSelected }) => {
  const { t } = useI18n();
  const filePath = content.file_path || "";
  const [fileExists, setFileExists] = useState<boolean | null>(null);

  const noteTextClassName = `mt-1 text-xs truncate min-w-0 ${isSelected ? "text-foreground" : "text-secondary"}`.trim();
  const fileNameColorClass = isSelected ? "text-background" : "text-foreground";

  const noteTextPreview = useMemo(
    () =>
      smartTruncate(content.note_text || "", {
        maxLength: CONTENT_PREVIEW_MAX_LENGTH,
        maxLines: 1,
        atWordBoundary: true,
      }),
    [content.note_text],
  );

  useEffect(() => {
    if (!filePath) {
      setFileExists(false);
      return;
    }
    let cancelled = false;
    invoke<boolean>("check_file_exists", { input: { file_path: filePath } })
      .then((exists) => {
        if (!cancelled) setFileExists(exists);
      })
      .catch(() => {
        if (!cancelled) setFileExists(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) {
    return (
      <DefaultThumbnail
        contentType={CONTENT_TYPE.FILE}
        className="h-full aspect-square rounded-sm flex-shrink-0"
        iconClassName="h-8 w-8"
      />
    );
  }

  // Still loading existence check
  if (fileExists === null) {
    return (
      <DefaultThumbnail
        contentType={CONTENT_TYPE.FILE}
        className="h-full aspect-square rounded-sm flex-shrink-0"
        iconClassName="h-8 w-8"
      />
    );
  }

  // File missing — graceful degradation
  if (!fileExists) {
    return (
      <div className="flex items-center gap-3 h-full">
        <DefaultThumbnail
          contentType={CONTENT_TYPE.FILE}
          className="h-full aspect-square rounded-sm flex-shrink-0 opacity-40"
          iconClassName="h-8 w-8"
        />
        <div className="min-w-0 flex-1">
          <p className={`text-xs truncate ${fileNameColorClass}`}>{filePath.split("/").pop()}</p>
          <p className="mt-1 text-[10px] text-destructive">{t("contentItem.fileNotFoundHint")}</p>
          {noteTextPreview && <p className={noteTextClassName}>{noteTextPreview}</p>}
        </div>
      </div>
    );
  }

  const category = getPreviewCategory(filePath);

  // Build a synthetic Content object with the appropriate path field
  // for the existing preview components
  switch (category) {
    case "image": {
      return <ImagePreview content={content} isSelected={isSelected} filePath={filePath} />;
    }
    case "video": {
      return <VideoPreview content={content} isSelected={isSelected} filePath={filePath} />;
    }
    case "audio": {
      return <AudioPreview content={content} isSelected={isSelected} filePath={filePath} />;
    }
    default:
      return <GenericFilePreview content={content} isSelected={isSelected} />;
  }
};
