import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import VideoPreviewDialog from "../modals/VideoPreviewDialog";
import { resolveMediaSrc } from "../../utils/mediaSrc";
import { isPlatformPlayableVideo } from "../../utils/videoCompatibility";
import { computeMetadataTimeoutMs } from "../../utils/videoTimeout";
import { generateVideoThumbnail } from "../../lib/ipc";
import { updateContentThumbnail } from "../../api/contents";
import { useContentDataStore } from "../../store";
import { FileInfoText } from "./FileInfoText";
import { useFileInfo } from "./useFileInfo";
import type { Content } from "../../types";

interface VideoPreviewProps {
  content: Content;
  isSelected: boolean;
  filePath?: string;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({ content, isSelected, filePath: filePathProp }) => {
  const { t } = useI18n();

  const sourcePath = filePathProp || content.file_path || "";
  const { fileName, extension, fileSize } = useFileInfo(sourcePath);

  const videoSrc = useMemo(() => {
    if (!sourcePath) return null;
    return resolveMediaSrc(sourcePath);
  }, [sourcePath]);

  const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(() => {
    if (!videoSrc) return null;
    if (!isPlatformPlayableVideo(extension)) return null;
    return videoSrc;
  });
  // Offline first-frame JPEG for containers the platform webview cannot
  // decode (e.g. mkv on macOS). Populated asynchronously by qlmanage.
  const [offlineThumbSrc, setOfflineThumbSrc] = useState<string | null>(null);
  // True when thumbnail generation/loading was attempted but failed.
  // Drives a small warning overlay on DefaultThumbnail so users can tell
  // "video file with failed preview" apart from "non-video default icon".
  const [thumbFailed, setThumbFailed] = useState(false);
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

  // Reset failure flag whenever the underlying source changes — a new file
  // deserves a fresh attempt without inheriting a stale failure state.
  useEffect(() => {
    setThumbFailed(false);
  }, [sourcePath]);

  // When the platform cannot decode the container, request an offline
  // first-frame JPEG from the backend (macOS qlmanage / Windows
  // IShellItemImageFactory). Non-fatal: leaves offlineThumbSrc null on
  // failure, falling back to DefaultThumbnail with the failure overlay.
  useEffect(() => {
    if (!sourcePath || isPlatformPlayableVideo(extension)) {
      setOfflineThumbSrc(null);
      return;
    }

    // ponytail: reuse persisted thumbnail_path — avoids re-running qlmanage/IShellItemImageFactory on every mount
    const existingThumb = content.thumbnail_path;
    if (existingThumb) {
      setOfflineThumbSrc(resolveMediaSrc(existingThumb));
      return;
    }

    let cancelled = false;
    generateVideoThumbnail(sourcePath)
      .then(async (thumbPath) => {
        if (cancelled) return;
        if (!thumbPath) {
          setThumbFailed(true);
          return;
        }
        // Persist so subsequent mounts skip generation
        try {
          await updateContentThumbnail(content.id, thumbPath);
          useContentDataStore.getState().updateContent(content.id, { thumbnail_path: thumbPath });
        } catch {
          // ponytail: persist failure shouldn't block display — file exists on disk for this session
        }
        if (!cancelled) setOfflineThumbSrc(resolveMediaSrc(thumbPath));
      })
      .catch(() => {
        if (!cancelled) setThumbFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sourcePath, extension, content.thumbnail_path, content.id]);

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
    } catch {}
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
              className="block h-full w-full object-cover bg-background"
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
                setThumbFailed(true);
              }}
            />
            <span
              data-testid="video-thumbnail-play-icon"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-colors duration-400 group-hover:text-primary">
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
            rapidAlias={content.rapid_alias}
            isSelected={isSelected}
          />
        </div>
      : offlineThumbSrc ?
        <div className="flex items-center gap-3 h-full">
          <div className="group relative h-full aspect-square rounded-sm overflow-hidden flex-shrink-0 bg-background">
            <img
              src={offlineThumbSrc}
              alt=""
              className="block h-full w-full object-cover bg-background"
              onError={() => {
                setOfflineThumbSrc(null);
                setThumbFailed(true);
              }}
            />
            <span
              data-testid="video-thumbnail-play-icon"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-colors duration-400 group-hover:text-primary">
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
            rapidAlias={content.rapid_alias}
            isSelected={isSelected}
          />
        </div>
      : <div className="flex items-center gap-3 h-full">
          <div className="group relative h-full aspect-square rounded-sm overflow-hidden flex-shrink-0">
            <DefaultThumbnail
              contentType={CONTENT_TYPE.FILE}
              className="h-full aspect-square rounded-sm"
              iconClassName="h-8 w-8"
            />
            {thumbFailed && (
              <span
                aria-hidden="true"
                title={t("contentItem.videoThumbnailFailed")}
                className="pointer-events-none absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-destructive text-white"
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
                  <path d="M12 2L1 21h22L12 2zm0 4.83L19.53 19H4.47L12 6.83zM11 10v5h2v-5h-2zm0 6v2h2v-2h-2z" />
                </svg>
              </span>
            )}
          </div>
          <FileInfoText
            fileName={fileName}
            extension={extension}
            fileSize={fileSize}
            noteText={content.note_text || ""}
            rapidAlias={content.rapid_alias}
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
