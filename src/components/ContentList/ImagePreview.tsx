import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import ImagePreviewDialog from "../modals/ImagePreviewDialog";
import { resolveImageSrc } from "../../utils/imageSrc";
import { smartTruncate } from "../../utils/textTruncation";
import { formatFileSize, getFileExtension } from "../../utils/filePreview";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { Content } from "../../types";

interface ImagePreviewProps {
  content: Content;
  isSelected: boolean;
  /** Override file path (used by FilePreviewRouter for file type content) */
  filePath?: string;
}

export const ImagePreview: React.FC<ImagePreviewProps> = ({ content, isSelected, filePath: filePathProp }) => {
  const { t } = useI18n();

  const noteTextClassName = `text-xs font-medium truncate min-w-0 ${
    isSelected ? "text-foreground" : "text-secondary"
  }`.trim();

  const noteTextPreview = useMemo(
    () =>
      smartTruncate(content.note_text || "", {
        maxLength: CONTENT_PREVIEW_MAX_LENGTH,
        maxLines: 1,
        atWordBoundary: true,
      }),
    [content.note_text],
  );

  const sourcePath = filePathProp || content.file_path || "";
  const fileName = sourcePath.split("/").pop() || sourcePath.split("\\").pop() || "";
  const extension = getFileExtension(sourcePath);
  const [fileSize, setFileSize] = useState<number | null>(null);

  useEffect(() => {
    if (!sourcePath) return;
    let cancelled = false;
    invoke<{ size: number }>("get_file_info", { input: { file_path: sourcePath } })
      .then((info) => {
        if (!cancelled) setFileSize(info.size);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sourcePath]);

  const imageSrc = useMemo(() => {
    if (!sourcePath) return null;
    return resolveImageSrc(sourcePath);
  }, [sourcePath]);

  const [displayImageSrc, setDisplayImageSrc] = useState<string | null>(imageSrc);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [isItemImagePreviewOpen, setIsItemImagePreviewOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState("");

  const isMountedRef = useRef(true);
  const attemptedImageFallbackRef = useRef(false);

  useEffect(() => {
    attemptedImageFallbackRef.current = false;
    setImageLoadFailed(false);
    setDisplayImageSrc(imageSrc);
  }, [imageSrc]);

  useEffect(() => {
    if (previewImageSrc && previewImageSrc !== (displayImageSrc || "")) {
      setIsItemImagePreviewOpen(false);
      setPreviewImageSrc("");
    }
  }, [previewImageSrc, displayImageSrc]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleImageLoadError = useCallback(async () => {
    if (!sourcePath || attemptedImageFallbackRef.current) {
      setImageLoadFailed(true);
      return;
    }

    attemptedImageFallbackRef.current = true;
    try {
      const fallbackDataUrl = await invoke<string>("read_content_file_data_url", { input: { file_path: sourcePath } });
      if (isMountedRef.current && fallbackDataUrl) {
        setDisplayImageSrc(fallbackDataUrl);
      } else {
        setImageLoadFailed(true);
      }
    } catch (error) {
      console.error("Failed to load image fallback data URL:", error);
      const errorMessage = String(error);
      if (errorMessage.includes("No such file") || errorMessage.includes("cannot find")) {
        console.warn("Image file not found:", sourcePath);
      }
      setImageLoadFailed(true);
    }
  }, [sourcePath]);

  const handleOpenImagePreview = useCallback((e: React.MouseEvent, src: string | null) => {
    e.stopPropagation();
    if (!src) {
      return;
    }
    setPreviewImageSrc(src);
    setIsItemImagePreviewOpen(true);
  }, []);

  return (
    <>
      {displayImageSrc && !imageLoadFailed ?
        <div className="flex items-center gap-3 h-full">
          <button
            type="button"
            onClick={(e) => handleOpenImagePreview(e, displayImageSrc)}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="h-full aspect-square rounded-[8px] flex-shrink-0 perfect-flat"
            aria-label={t("contentItem.clickToPreviewFile")}
          >
            <img
              src={displayImageSrc}
              alt={t("contentItem.filePreview")}
              className="h-full aspect-square object-cover rounded-[8px]"
              loading="lazy"
              onError={handleImageLoadError}
            />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium truncate">{fileName}</p>
            <div className="flex items-center gap-2 text-xs text-foreground-variant">
              {extension && <span className="uppercase">{extension}</span>}
              {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
            </div>
            {noteTextPreview && (
              <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                {noteTextPreview}
              </p>
            )}
          </div>
        </div>
      : <div className="flex items-center gap-3 h-full">
          <DefaultThumbnail
            contentType={CONTENT_TYPE.FILE}
            className="h-full aspect-square rounded-[8px] flex-shrink-0"
            iconClassName="h-8 w-8"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium truncate">{fileName}</p>
            <div className="flex items-center gap-2 text-xs text-foreground-variant">
              {extension && <span className="uppercase">{extension}</span>}
              {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
            </div>
            {noteTextPreview && (
              <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                {noteTextPreview}
              </p>
            )}
          </div>
        </div>
      }

      <ImagePreviewDialog
        isOpen={isItemImagePreviewOpen}
        onOpenChange={(open) => {
          setIsItemImagePreviewOpen(open);
          if (!open) {
            setPreviewImageSrc("");
          }
        }}
        imageSrc={previewImageSrc}
      />
    </>
  );
};
