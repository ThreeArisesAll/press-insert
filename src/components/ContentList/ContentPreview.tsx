import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useNotificationStore } from "../../store";
import { DefaultThumbnail } from "../DefaultThumbnail";
import ImagePreviewDialog from "../modals/ImagePreviewDialog";
import VideoPreviewDialog from "../modals/VideoPreviewDialog";
import AudioPreviewDialog from "../modals/AudioPreviewDialog";
import { Refresh } from "../icons";
import { resolveImageSrc } from "../../utils/imageSrc";
import { openExternalUrl } from "../../utils/externalLinks";
import { smartTruncate, truncateNoteText } from "../../utils/textTruncation";
import { ContentItemTooltip, ActionButtonTooltip } from "./TooltipComponents";
import {
  CONTENT_PREVIEW_MAX_LENGTH,
  CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
  CONTENT_ITEM_TOOLTIP_MAX_LINES,
} from "./constants";
import type { Content } from "../../types";

const MAX_THUMBNAIL_RETRIES = 2;
const THUMBNAIL_RETRY_DELAY_MS = 2000;

interface ContentPreviewProps {
  content: Content;
  isSelected: boolean;
  showContentItemTooltip: boolean;
}

export const ContentPreview: React.FC<ContentPreviewProps> = ({ content, isSelected, showContentItemTooltip }) => {
  const { t } = useI18n();

  const previewTextClassName = `text-xs font-medium truncate min-w-0 ${isSelected ? "text-background" : ""}`.trim();
  const noteTextClassName = `text-xs font-medium truncate min-w-0 ${
    isSelected ? "text-foreground" : "text-secondary"
  }`.trim();

  // ============================================================
  // Preview text computation
  // ============================================================

  const contentPreview = useMemo(() => {
    if (content.content_type === "text") {
      return content.text_value || "";
    }
    if (content.content_type === "video") {
      return "";
    }
    if (content.content_type === "audio") {
      return "";
    }
    if (content.content_type === "url") {
      return content.url_value || "";
    }
    return t("contentItem.imagePrefix");
  }, [content]);

  const truncatedPreview = useMemo(
    () => smartTruncate(contentPreview, { maxLength: CONTENT_PREVIEW_MAX_LENGTH, maxLines: 1, atWordBoundary: true }),
    [contentPreview],
  );
  const noteTextPreview = useMemo(
    () =>
      smartTruncate(content.note_text || "", {
        maxLength: CONTENT_PREVIEW_MAX_LENGTH,
        maxLines: 1,
        atWordBoundary: true,
      }),
    [content.note_text],
  );
  const noteDisplay = useMemo(() => truncateNoteText(content.note_text || ""), [content.note_text]);
  const contentItemTooltipContent = useMemo(() => {
    const text =
      content.content_type === "text" || content.content_type === "url" ?
        contentPreview.trim()
      : (content.note_text || "").trim();

    const truncatedText = smartTruncate(text, {
      maxLength: CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
      maxLines: CONTENT_ITEM_TOOLTIP_MAX_LINES,
      atWordBoundary: true,
    });

    if (!truncatedText) {
      return "";
    }

    const tags = content.tags?.map((t) => t.trim()).filter(Boolean);

    if (!tags || tags.length === 0) {
      return truncatedText;
    }

    return (
      <div className="content-item-tooltip-body">
        <span className="content-item-tooltip-text">{truncatedText}</span>
        <span className="content-item-tooltip-tags text-secondary">#{tags.join(" #")}</span>
      </div>
    );
  }, [content.content_type, contentPreview, content.note_text, content.tags]);
  const shouldShowCardTooltip =
    showContentItemTooltip &&
    (typeof contentItemTooltipContent === "string" ? contentItemTooltipContent.length > 0 : true);

  // ============================================================
  // Media source resolution
  // ============================================================

  const imageSrc = useMemo(() => {
    if (!content.image_path) return null;
    return resolveImageSrc(content.image_path);
  }, [content.image_path]);
  const videoSrc = useMemo(() => {
    if (!content.video_path) return null;
    return resolveImageSrc(content.video_path);
  }, [content.video_path]);
  const audioSrc = useMemo(() => {
    if (!content.audio_path) return null;
    return resolveImageSrc(content.audio_path);
  }, [content.audio_path]);
  const thumbnailSrc = useMemo(() => {
    if (!content.thumbnail_path) return null;
    return resolveImageSrc(content.thumbnail_path);
  }, [content.thumbnail_path]);
  const hasFullHeightMediaPreview = useMemo(
    () =>
      (content.content_type === "image" && Boolean(content.image_path)) ||
      (content.content_type === "video" && Boolean(content.video_path)) ||
      (content.content_type === "audio" && Boolean(content.audio_path)) ||
      content.content_type === "url",
    [content.content_type, content.image_path, content.video_path, content.audio_path],
  );

  // ============================================================
  // Media display state
  // ============================================================

  const [displayImageSrc, setDisplayImageSrc] = useState<string | null>(imageSrc);
  const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(videoSrc);
  const [displayAudioSrc, setDisplayAudioSrc] = useState<string | null>(audioSrc);
  const [displayThumbnailSrc, setDisplayThumbnailSrc] = useState<string | null>(thumbnailSrc);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [thumbnailRetryKey, setThumbnailRetryKey] = useState(0);
  const [isRefreshingThumbnail, setIsRefreshingThumbnail] = useState(false);

  // ============================================================
  // Preview dialog state
  // ============================================================

  const [isItemImagePreviewOpen, setIsItemImagePreviewOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState("");
  const [isItemVideoPreviewOpen, setIsItemVideoPreviewOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState("");
  const [isItemAudioPreviewOpen, setIsItemAudioPreviewOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState("");

  // ============================================================
  // Refs
  // ============================================================

  const isMountedRef = useRef(true);
  const videoThumbnailRefs = useRef(new Map<string, HTMLVideoElement>());
  const attemptedImageFallbackRef = useRef(false);
  const thumbnailRetryCountRef = useRef(0);
  const thumbnailRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ============================================================
  // Effects: sync media sources
  // ============================================================

  useEffect(() => {
    attemptedImageFallbackRef.current = false;
    setImageLoadFailed(false);
    setDisplayImageSrc(imageSrc);
  }, [imageSrc]);
  useEffect(() => {
    setDisplayVideoSrc(videoSrc);
  }, [videoSrc]);
  useEffect(() => {
    setDisplayAudioSrc(audioSrc);
  }, [audioSrc]);
  useEffect(() => {
    setDisplayThumbnailSrc(thumbnailSrc);
    thumbnailRetryCountRef.current = 0;
    setThumbnailRetryKey(0);
    setIsRefreshingThumbnail(false);
    if (thumbnailRetryTimerRef.current !== null) {
      clearTimeout(thumbnailRetryTimerRef.current);
      thumbnailRetryTimerRef.current = null;
    }
  }, [thumbnailSrc]);

  // ============================================================
  // Effects: cleanup preview dialog state
  // ============================================================

  useEffect(() => {
    if (previewImageSrc && previewImageSrc !== (displayImageSrc || "")) {
      setIsItemImagePreviewOpen(false);
      setPreviewImageSrc("");
    }
  }, [previewImageSrc, displayImageSrc]);

  useEffect(() => {
    if (previewVideoSrc && previewVideoSrc !== (displayVideoSrc || "")) {
      setIsItemVideoPreviewOpen(false);
      setPreviewVideoSrc("");
    }
  }, [previewVideoSrc, displayVideoSrc]);
  useEffect(() => {
    if (previewAudioSrc && previewAudioSrc !== (displayAudioSrc || "")) {
      setIsItemAudioPreviewOpen(false);
      setPreviewAudioSrc("");
    }
  }, [previewAudioSrc, displayAudioSrc]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (thumbnailRetryTimerRef.current !== null) {
        clearTimeout(thumbnailRetryTimerRef.current);
        thumbnailRetryTimerRef.current = null;
      }
    };
  }, []);

  // ============================================================
  // Image load error handler
  // ============================================================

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
      setImageLoadFailed(true);
    }
  }, [content.image_path]);

  // ============================================================
  // Thumbnail load error handler (with auto-retry)
  // ============================================================

  const handleThumbnailLoadError = useCallback(() => {
    setIsRefreshingThumbnail(false);
    if (thumbnailRetryCountRef.current < MAX_THUMBNAIL_RETRIES) {
      thumbnailRetryCountRef.current += 1;
      thumbnailRetryTimerRef.current = setTimeout(() => {
        if (!isMountedRef.current) {
          return;
        }
        setThumbnailRetryKey((k) => k + 1);
        setDisplayThumbnailSrc(thumbnailSrc);
      }, THUMBNAIL_RETRY_DELAY_MS);
    } else {
      setDisplayThumbnailSrc(null);
    }
  }, [thumbnailSrc]);

  const handleThumbnailManualRetry = useCallback(async () => {
    if (content.content_type !== "url" || !content.url_value) {
      return;
    }
    setIsRefreshingThumbnail(true);
    try {
      const updated = await invoke<Content>("refresh_url_thumbnail", { contentId: content.id });
      useContentDataStore.getState().updateContent(content.id, updated);
      setThumbnailRetryKey((k) => k + 1);
      setDisplayThumbnailSrc(thumbnailSrc);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      useNotificationStore.getState().enqueue({ message, type: "error" });
      setIsRefreshingThumbnail(false);
    }
  }, [content.id, content.content_type, content.url_value, thumbnailSrc]);

  const handleThumbnailLoadSuccess = useCallback(() => {
    setTimeout(() => {
      if (isMountedRef.current) {
        setIsRefreshingThumbnail(false);
      }
    }, 300);
  }, []);

  // ============================================================
  // Preview dialog open handlers
  // ============================================================

  const handleOpenImagePreview = useCallback((e: React.MouseEvent, src: string | null) => {
    e.stopPropagation();
    if (!src) {
      return;
    }
    setPreviewImageSrc(src);
    setIsItemImagePreviewOpen(true);
  }, []);

  const handleOpenVideoPreview = useCallback((e: React.MouseEvent, src: string | null) => {
    e.stopPropagation();
    if (!src) {
      return;
    }
    setPreviewVideoSrc(src);
    setIsItemVideoPreviewOpen(true);
  }, []);
  const handleOpenAudioPreview = useCallback((e: React.MouseEvent, src: string | null) => {
    e.stopPropagation();
    if (!src) {
      return;
    }
    setPreviewAudioSrc(src);
    setIsItemAudioPreviewOpen(true);
  }, []);

  const handleOpenUrl = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!content.url_value) {
        return;
      }
      openExternalUrl(content.url_value);
    },
    [content.url_value],
  );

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

  // ============================================================
  // Render
  // ============================================================

  return (
    <>
      <ContentItemTooltip
        enabled={shouldShowCardTooltip}
        content={contentItemTooltipContent}
        wrapperClassName={`flex-1 min-w-0 ${hasFullHeightMediaPreview ? "h-full" : ""}`.trim()}
        wrapperStyle={{ display: "block" }}
        triggerAnchor="wrapper"
        anchorSelector="[data-content-id]"
      >
        <div className={`flex-1 min-w-0 ${hasFullHeightMediaPreview ? "h-full" : ""}`.trim()}>
          {content.content_type === "image" && displayImageSrc && !imageLoadFailed ?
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
          : content.content_type === "image" ?
            <div className="flex items-center gap-3 h-full">
              <DefaultThumbnail
                contentType="image"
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
          : content.content_type === "video" && displayVideoSrc ?
            <div className="flex items-center gap-3 h-full">
              <button
                type="button"
                onClick={(e) => handleOpenVideoPreview(e, displayVideoSrc)}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="group relative h-full aspect-square rounded-[8px] overflow-hidden flex-shrink-0 perfect-flat"
                aria-label={t("contentItem.clickToPreviewVideo")}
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
                {noteTextPreview && (
                  <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {noteTextPreview}
                  </p>
                )}
              </div>
            </div>
          : content.content_type === "video" ?
            <div className="flex items-center gap-3 h-full">
              <DefaultThumbnail
                contentType="video"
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
          : content.content_type === "audio" && displayAudioSrc ?
            <div className="flex items-center gap-3 h-full">
              <button
                type="button"
                onClick={(e) => handleOpenAudioPreview(e, displayAudioSrc)}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="group relative h-full aspect-square rounded-[8px] overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
                aria-label={t("contentItem.clickToPreviewAudio")}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-[10%] rounded-full border border-white/10 bg-[radial-gradient(circle,_rgba(255,255,255,0.25)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.85)_70%,_rgba(0,0,0,0.95)_100%)]"
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-500/50 to-zinc-700/10"
                />
                <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                  <span className="h-3 w-3 rounded-full bg-zinc-100/90 ring-2 ring-zinc-900/90" />
                </span>
                <span
                  data-testid="audio-thumbnail-play-icon"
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
                {noteTextPreview && (
                  <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {noteTextPreview}
                  </p>
                )}
              </div>
            </div>
          : content.content_type === "audio" ?
            <div className="flex items-center gap-3 h-full">
              <DefaultThumbnail
                contentType="audio"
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
          : content.content_type === "url" && displayThumbnailSrc ?
            <div className="flex items-center gap-3 h-full">
              <button
                type="button"
                onClick={handleOpenUrl}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="group relative h-full aspect-square rounded-[8px] overflow-hidden flex-shrink-0 perfect-flat"
                aria-label={t("contentItem.clickToOpenUrl")}
              >
                <img
                  key={thumbnailRetryKey}
                  src={displayThumbnailSrc}
                  alt={content.url_value || ""}
                  className="block h-full w-full object-cover"
                  loading="lazy"
                  onLoad={handleThumbnailLoadSuccess}
                  onError={handleThumbnailLoadError}
                />
                <ActionButtonTooltip content={t("contentItem.refreshThumbnail")}>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleThumbnailManualRetry();
                    }}
                    disabled={isRefreshingThumbnail}
                    className={
                      isRefreshingThumbnail ?
                        "absolute bottom-1 left-1 rounded-sm bg-foreground/80 p-1.5 text-white opacity-50 cursor-not-allowed perfect-flat"
                      : "absolute bottom-1 left-1 rounded-sm bg-foreground/80 p-1.5 text-white hover:bg-primary hover:text-foreground opacity-0 group-hover:opacity-100 transition-opacity perfect-flat"
                    }
                  >
                    <span
                      style={
                        isRefreshingThumbnail ?
                          { display: "block", animation: "pi-thumbnail-spin 1s linear infinite" }
                        : undefined
                      }
                    >
                      <Refresh className="h-3 w-3" />
                    </span>
                  </button>
                </ActionButtonTooltip>
              </button>
              <div className="min-w-0 flex-1">
                {content.url_value && (
                  <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {content.url_value}
                  </p>
                )}
                {noteTextPreview && (
                  <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {noteTextPreview}
                  </p>
                )}
              </div>
            </div>
          : content.content_type === "url" ?
            <div className="flex items-center gap-3 h-full">
              <button
                type="button"
                onClick={handleOpenUrl}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="group relative h-full aspect-square rounded-[8px] overflow-hidden flex-shrink-0 perfect-flat"
                aria-label={t("contentItem.clickToOpenUrl")}
              >
                <div className="relative h-full w-full">
                  <DefaultThumbnail contentType="url" className="h-full w-full" iconClassName="h-8 w-8" />
                  <ActionButtonTooltip content={t("contentItem.refreshThumbnail")}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleThumbnailManualRetry();
                      }}
                      disabled={isRefreshingThumbnail}
                      className={
                        isRefreshingThumbnail ?
                          "absolute bottom-1 left-1 rounded-sm bg-foreground/80 p-1.5 text-white opacity-50 cursor-not-allowed perfect-flat"
                        : "absolute bottom-1 left-1 rounded-sm bg-foreground/80 p-1.5 text-white hover:bg-primary hover:text-foreground perfect-flat"
                      }
                    >
                      <span
                        style={
                          isRefreshingThumbnail ?
                            { display: "block", animation: "pi-thumbnail-spin 1s linear infinite" }
                          : undefined
                        }
                      >
                        <Refresh className="h-3 w-3" />
                      </span>
                    </button>
                  </ActionButtonTooltip>
                </div>
              </button>
              <div className="min-w-0 flex-1">
                {content.url_value && (
                  <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {content.url_value}
                  </p>
                )}
                {noteTextPreview && (
                  <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {noteTextPreview}
                  </p>
                )}
              </div>
            </div>
          : <div className="flex items-center justify-between gap-2 min-w-0">
              <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                {truncatedPreview}
              </p>
              {content.note_text && noteDisplay.text ?
                <span
                  className={`text-xs font-medium shrink-0 text-right ${isSelected ? "text-foreground" : "text-secondary"}`}
                  style={
                    noteDisplay.truncated ?
                      {
                        maskImage: "linear-gradient(to right, black 85%, transparent 100%)",
                        WebkitMaskImage: "linear-gradient(to right, black 85%, transparent 100%)",
                      }
                    : undefined
                  }
                >
                  {noteDisplay.text}
                </span>
              : null}
            </div>
          }
        </div>
      </ContentItemTooltip>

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
      <AudioPreviewDialog
        isOpen={isItemAudioPreviewOpen}
        onOpenChange={(open) => {
          setIsItemAudioPreviewOpen(open);
          if (!open) {
            setPreviewAudioSrc("");
          }
        }}
        audioSrc={previewAudioSrc}
      />
    </>
  );
};
