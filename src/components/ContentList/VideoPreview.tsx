import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import VideoPreviewDialog from "../modals/VideoPreviewDialog";
import { resolveImageSrc } from "../../utils/imageSrc";
import { smartTruncate } from "../../utils/textTruncation";
import { formatFileSize, getFileExtension } from "../../utils/filePreview";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { Content } from "../../types";

interface VideoPreviewProps {
  content: Content;
  isSelected: boolean;
  /** Override file path (used by FilePreviewRouter for file type content) */
  filePath?: string;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({ content, isSelected, filePath: filePathProp }) => {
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

  const videoSrc = useMemo(() => {
    if (!sourcePath) return null;
    return resolveImageSrc(sourcePath);
  }, [sourcePath]);

  const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(videoSrc);
  const [isItemVideoPreviewOpen, setIsItemVideoPreviewOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState("");

  const videoThumbnailRefs = useRef(new Map<string, HTMLVideoElement>());

  useEffect(() => {
    setDisplayVideoSrc(videoSrc);
  }, [videoSrc]);

  useEffect(() => {
    if (previewVideoSrc && previewVideoSrc !== (displayVideoSrc || "")) {
      setIsItemVideoPreviewOpen(false);
      setPreviewVideoSrc("");
    }
  }, [previewVideoSrc, displayVideoSrc]);

  const handleOpenVideoPreview = useCallback((e: React.MouseEvent, src: string | null) => {
    e.stopPropagation();
    if (!src) {
      return;
    }
    setPreviewVideoSrc(src);
    setIsItemVideoPreviewOpen(true);
  }, []);

  const handleVideoThumbnailLoadedData = useCallback((src: string | null) => {
    if (!src) {
      return;
    }
    const videoEl = videoThumbnailRefs.current.get(src);
    if (!videoEl || videoEl.currentTime > 0) {
      return;
    }
    try {
      videoEl.currentTime = 0.05;
    } catch {
      // Ignore seek failures for formats that don't allow it.
    }
  }, []);

  return (
    <>
      {displayVideoSrc ?
        <div className="flex items-center gap-3 h-full">
          <button
            type="button"
            onClick={(e) => handleOpenVideoPreview(e, displayVideoSrc)}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="group relative h-full aspect-square rounded-[8px] overflow-hidden flex-shrink-0 perfect-flat"
            aria-label={t("contentItem.clickToPreviewFile")}
          >
            <video
              ref={(element) => {
                if (!displayVideoSrc) {
                  return;
                }
                if (element) {
                  videoThumbnailRefs.current.set(displayVideoSrc, element);
                  return;
                }
                videoThumbnailRefs.current.delete(displayVideoSrc);
              }}
              src={displayVideoSrc}
              muted
              playsInline
              preload="metadata"
              className="block h-full w-full object-cover"
              onLoadedData={() => handleVideoThumbnailLoadedData(displayVideoSrc)}
              onError={() => setDisplayVideoSrc(null)}
            />
            <span
              data-testid="video-thumbnail-play-icon"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 group-hover:scale-105">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="h-6 w-6 translate-x-px"
                >
                  <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                </svg>
              </span>
            </span>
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

      <VideoPreviewDialog
        isOpen={isItemVideoPreviewOpen}
        onOpenChange={(open) => {
          setIsItemVideoPreviewOpen(open);
          if (!open) {
            setPreviewVideoSrc("");
          }
        }}
        videoSrc={previewVideoSrc}
      />
    </>
  );
};
