import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readContentFileDataUrl } from "../../api";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import ImagePreviewDialog from "../modals/ImagePreviewDialog";
import { resolveMediaSrc } from "../../utils/mediaSrc";
import { FileInfoText } from "./FileInfoText";
import { useFileInfo } from "./useFileInfo";
import type { Content } from "../../types";

interface ImagePreviewProps {
  content: Content;
  isSelected: boolean;
  filePath?: string;
}

export const ImagePreview: React.FC<ImagePreviewProps> = ({ content, isSelected, filePath: filePathProp }) => {
  const { t } = useI18n();

  const sourcePath = filePathProp || content.file_path || "";
  const { fileName, extension, fileSize } = useFileInfo(sourcePath);

  const imageSrc = useMemo(() => {
    if (!sourcePath) return null;
    return resolveMediaSrc(sourcePath);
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
      const fallbackDataUrl = await readContentFileDataUrl(sourcePath);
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
            className="h-full aspect-square rounded-sm flex-shrink-0 perfect-flat"
            aria-label={t("contentItem.clickToPreviewFile")}
          >
            <img
              src={displayImageSrc}
              alt={t("contentItem.filePreview")}
              className="h-full aspect-square object-cover rounded-sm bg-background"
              loading="lazy"
              onError={handleImageLoadError}
            />
          </button>
          <FileInfoText
            fileName={fileName}
            extension={extension}
            fileSize={fileSize}
            noteText={content.note_text || ""}
            rapidAlias={content.rapid_alias}
            isSelected={isSelected}
            content={content}
          />
        </div>
      : <div className="flex items-center gap-3 h-full">
          <DefaultThumbnail
            contentType={CONTENT_TYPE.FILE}
            className="h-full aspect-square rounded-sm flex-shrink-0"
            iconClassName="h-8 w-8"
          />
          <FileInfoText
            fileName={fileName}
            extension={extension}
            fileSize={fileSize}
            noteText={content.note_text || ""}
            rapidAlias={content.rapid_alias}
            isSelected={isSelected}
            content={content}
          />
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
        filePath={sourcePath}
      />
    </>
  );
};
