import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import VideoPreviewDialog from "../modals/VideoPreviewDialog";
import { resolveImageSrc } from "../../utils/imageSrc";
import { isPlatformPlayableVideo } from "../../utils/videoCompatibility";
import { computeMetadataTimeoutMs } from "../../utils/videoTimeout";
import { generateVideoThumbnail } from "../../lib/ipc";
import { FileInfoText } from "./FileInfoText";
import { useFileInfo } from "./useFileInfo";
import type { Content } from "../../types";

interface VideoPreviewProps {
  content: Content;
  isSelected: boolean;
  /** Override file path (used by FilePreviewRouter for file type content) */
  filePath?: string;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({ content, isSelected, filePath: filePathProp }) => {
  const { t } = useI18n();

  const sourcePath = filePathProp || content.file_path || "";
  const { fileName, extension, fileSize } = useFileInfo(sourcePath);

  const videoSrc = useMemo(() => {
    if (!sourcePath) return null;
    return resolveImageSrc(sourcePath);
  }, [sourcePath]);

  const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(() => {
    if (!videoSrc) return null;
    if (!isPlatformPlayableVideo(extension)) return null;
    return videoSrc;
  });
  // Offline first-frame JPEG for containers the platform webview cannot
  // decode (e.g. mkv on macOS). Populated asynchronously by qlmanage.
  const [offlineThumbSrc, setOfflineThumbSrc] = useState<string | null>(null);
  const [isItemVideoPreviewOpen, setIsItemVideoPreviewOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState("");

  const videoThumbnailRefs = useRef(new Map<string, HTMLVideoElement>());
  const metadataTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!videoSrc) {
      setDisplayVideoSrc(null);
      return;
    }
    setDisplayVideoSrc(isPlatformPlayableVideo(extension) ? videoSrc : null);
  }, [videoSrc, extension]);

  // When the platform cannot decode the container, request an offline
  // first-frame JPEG from the backend (macOS qlmanage). Non-fatal: leaves
  // offlineThumbSrc null on failure, falling back to DefaultThumbnail.
  useEffect(() => {
    if (!sourcePath || isPlatformPlayableVideo(extension)) {
      setOfflineThumbSrc(null);
      return;
    }
    let cancelled = false;
    generateVideoThumbnail(sourcePath)
      .then((thumbPath) => {
        if (cancelled || !thumbPath) return;
        setOfflineThumbSrc(resolveImageSrc(thumbPath));
      })
      .catch(() => {
        // Probing/generation failure is non-fatal; leave null.
      });
    return () => {
      cancelled = true;
    };
  }, [sourcePath, extension]);

  useEffect(() => {
    if (previewVideoSrc && previewVideoSrc !== (displayVideoSrc || "")) {
      setIsItemVideoPreviewOpen(false);
      setPreviewVideoSrc("");
    }
  }, [previewVideoSrc, displayVideoSrc]);

  // Cleanup metadata timeout + ref map on unmount
  useEffect(() => {
    return () => {
      if (metadataTimeoutRef.current) {
        clearTimeout(metadataTimeoutRef.current);
      }
      videoThumbnailRefs.current.clear();
    };
  }, []);

  const handleOpenVideoPreview = useCallback((e: React.MouseEvent, src: string | null) => {
    e.stopPropagation();
    if (!src) {
      return;
    }
    setPreviewVideoSrc(src);
    setIsItemVideoPreviewOpen(true);
  }, []);

  // Seek to a small offset to reveal the first visible frame.
  // preload="metadata" only loads metadata; we must explicitly seek to
  // force the browser to fetch and display a video frame.
  const handleVideoThumbnailLoadedMetadata = useCallback((src: string | null) => {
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

  // Fallback: if metadata doesn't load within the dynamic timeout (e.g.
  // corrupt file, unsupported codec, or protocol issue), fall back to
  // DefaultThumbnail. Timeout scales with file size to accommodate large
  // MP4s whose moov atom sits at the end (no faststart).
  // Platform-unsupported containers are already filtered out in useState
  // initializer above and never enter this code path.
  useEffect(() => {
    if (!displayVideoSrc) {
      return;
    }
    if (metadataTimeoutRef.current) {
      clearTimeout(metadataTimeoutRef.current);
    }
    const timeoutMs = computeMetadataTimeoutMs(fileSize ?? 0);
    metadataTimeoutRef.current = setTimeout(() => {
      setDisplayVideoSrc(null);
    }, timeoutMs);
    return () => {
      if (metadataTimeoutRef.current) {
        clearTimeout(metadataTimeoutRef.current);
        metadataTimeoutRef.current = null;
      }
    };
  }, [displayVideoSrc, fileSize]);

  return (
    <>
      {displayVideoSrc ?
        <div className="flex items-center gap-3 h-full">
          <button
            type="button"
            onClick={(e) => handleOpenVideoPreview(e, displayVideoSrc)}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="group relative h-full aspect-square rounded-sm overflow-hidden flex-shrink-0 perfect-flat"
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
              className="block h-full w-full object-cover bg-black"
              onLoadedMetadata={() => {
                if (metadataTimeoutRef.current) {
                  clearTimeout(metadataTimeoutRef.current);
                  metadataTimeoutRef.current = null;
                }
                handleVideoThumbnailLoadedMetadata(displayVideoSrc);
              }}
              onError={() => {
                if (metadataTimeoutRef.current) {
                  clearTimeout(metadataTimeoutRef.current);
                  metadataTimeoutRef.current = null;
                }
                setDisplayVideoSrc(null);
              }}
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
          <FileInfoText
            fileName={fileName}
            extension={extension}
            fileSize={fileSize}
            noteText={content.note_text || ""}
            isSelected={isSelected}
          />
        </div>
      : offlineThumbSrc ?
        <div className="flex items-center gap-3 h-full">
          <div className="group relative h-full aspect-square rounded-sm overflow-hidden flex-shrink-0 bg-black">
            <img
              src={offlineThumbSrc}
              alt=""
              className="block h-full w-full object-cover"
              onError={() => setOfflineThumbSrc(null)}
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
          </div>
          <FileInfoText
            fileName={fileName}
            extension={extension}
            fileSize={fileSize}
            noteText={content.note_text || ""}
            isSelected={isSelected}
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
            isSelected={isSelected}
          />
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
        systemFilePath={sourcePath}
      />
    </>
  );
};
