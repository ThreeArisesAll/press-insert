import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import ImagePreviewDialog from "../modals/ImagePreviewDialog";
import { resolveImageSrc } from "../../utils/imageSrc";
import { smartTruncate } from "../../utils/textTruncation";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { Content } from "../../types";

interface ImagePreviewProps {
  content: Content;
  isSelected: boolean;
}

export const ImagePreview: React.FC<ImagePreviewProps> = ({ content, isSelected }) => {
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

  const imageSrc = useMemo(() => {
    if (!content.image_path) return null;
    return resolveImageSrc(content.image_path);
  }, [content.image_path]);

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
    if (!content.image_path || attemptedImageFallbackRef.current) {
      setImageLoadFailed(true);
      return;
    }

    attemptedImageFallbackRef.current = true;
    try {
      const fallbackDataUrl = await invoke<string>("read_content_image_data_url", {
        input: { image_path: content.image_path },
      });
      if (isMountedRef.current && fallbackDataUrl) {
        setDisplayImageSrc(fallbackDataUrl);
      } else {
        setImageLoadFailed(true);
      }
    } catch (error) {
      console.error("Failed to load image fallback data URL:", error);
      // Check if the error is due to file not found
      const errorMessage = String(error);
      if (errorMessage.includes("No such file") || errorMessage.includes("cannot find")) {
        console.warn("Image file not found:", content.image_path);
      }
      setImageLoadFailed(true);
    }
  }, [content.image_path]);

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
            aria-label={t("contentItem.clickToPreviewImage")}
          >
            <img
              src={displayImageSrc}
              alt={t("contentItem.imagePreview")}
              className="h-full aspect-square object-cover rounded-[8px]"
              loading="lazy"
              onError={handleImageLoadError}
            />
          </button>
          <div className="min-w-0 flex-1">
            {noteTextPreview && (
              <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                {noteTextPreview}
              </p>
            )}
          </div>
        </div>
      : <div className="flex items-center gap-3 h-full">
          <DefaultThumbnail
            contentType={CONTENT_TYPE.IMAGE}
            className="h-full aspect-square rounded-[8px] flex-shrink-0"
            iconClassName="h-8 w-8"
          />
          <div className="min-w-0 flex-1">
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
