import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import type { Content } from "../../../types";
import { resolveImageSrc } from "../../../utils/imageSrc";
import { getContentRapidId } from "../../../utils/contentRapidId";
import { DefaultThumbnail } from "../../DefaultThumbnail";
import { useI18n } from "../../../i18n";
import ImagePreviewDialog from "../ImagePreviewDialog";
import VideoPreviewDialog from "../VideoPreviewDialog";
import AudioPreviewDialog from "../AudioPreviewDialog";

export interface ContentPreviewCardProps {
  content: Content;
  previewText: string;
  rapidIdLabel: string;
}

/**
 * ContentPreviewCard Component
 *
 * Renders a compact content preview card showing:
 * - Media thumbnail (image/video/audio/url) with preview dialog triggers
 * - Truncated text preview (for text/url content types)
 * - Rapid ID display
 *
 * Manages its own media preview dialog state internally.
 * Used by DeleteContentModal and MoveContentModal.
 */
export const ContentPreviewCard: React.FC<ContentPreviewCardProps> = ({ content, previewText, rapidIdLabel }) => {
  const { t } = useI18n();
  const [isImagePreviewOpen, setIsImagePreviewOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState("");
  const [isVideoPreviewOpen, setIsVideoPreviewOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState("");
  const [isAudioPreviewOpen, setIsAudioPreviewOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState("");
  const [mediaLoadFailed, setMediaLoadFailed] = useState(false);

  // Reset media load state when content changes
  useEffect(() => {
    setMediaLoadFailed(false);
  }, [content]);

  const computedImagePreviewSrc = useMemo(() => {
    if (content.content_type !== CONTENT_TYPE.IMAGE || !content.image_path) return null;
    return resolveImageSrc(content.image_path);
  }, [content]);

  const computedVideoPreviewSrc = useMemo(() => {
    if (content.content_type !== CONTENT_TYPE.VIDEO || !content.video_path) return null;
    return resolveImageSrc(content.video_path);
  }, [content]);

  const computedAudioPreviewSrc = useMemo(() => {
    if (content.content_type !== CONTENT_TYPE.AUDIO || !content.audio_path) return null;
    return resolveImageSrc(content.audio_path);
  }, [content]);

  const computedThumbnailPreviewSrc = useMemo(() => {
    if (content.content_type !== CONTENT_TYPE.URL || !content.thumbnail_path) return null;
    return resolveImageSrc(content.thumbnail_path);
  }, [content]);

  const handleOpenImagePreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!computedImagePreviewSrc) return;
      setPreviewImageSrc(computedImagePreviewSrc);
      setIsImagePreviewOpen(true);
    },
    [computedImagePreviewSrc],
  );

  const handleOpenVideoPreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!computedVideoPreviewSrc) return;
      setPreviewVideoSrc(computedVideoPreviewSrc);
      setIsVideoPreviewOpen(true);
    },
    [computedVideoPreviewSrc],
  );

  const handleOpenAudioPreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!computedAudioPreviewSrc) return;
      setPreviewAudioSrc(computedAudioPreviewSrc);
      setIsAudioPreviewOpen(true);
    },
    [computedAudioPreviewSrc],
  );

  return (
    <>
      <div className="flex items-center gap-3">
        {content.content_type !== CONTENT_TYPE.TEXT &&
          (computedImagePreviewSrc && !mediaLoadFailed ?
            <button
              type="button"
              onClick={handleOpenImagePreview}
              className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] perfect-flat"
              aria-label={t("contentItem.clickToPreviewImage")}
            >
              <img
                src={computedImagePreviewSrc}
                alt=""
                className="h-full w-full object-cover"
                onError={() => setMediaLoadFailed(true)}
              />
            </button>
          : computedVideoPreviewSrc && !mediaLoadFailed ?
            <button
              type="button"
              onClick={handleOpenVideoPreview}
              className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] bg-black perfect-flat"
              aria-label={t("contentItem.clickToPreviewVideo")}
            >
              <video
                src={computedVideoPreviewSrc}
                muted
                playsInline
                preload="metadata"
                className="h-full w-full object-cover"
                onError={() => setMediaLoadFailed(true)}
              />
              <span
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                aria-hidden="true"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white">
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-3 w-3 translate-x-px">
                    <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                  </svg>
                </span>
              </span>
            </button>
          : computedAudioPreviewSrc && !mediaLoadFailed ?
            <button
              type="button"
              onClick={handleOpenAudioPreview}
              className="group relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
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
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 group-hover:scale-105">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="h-3 w-3 translate-x-px"
                  >
                    <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                  </svg>
                </span>
              </span>
            </button>
          : computedThumbnailPreviewSrc && !mediaLoadFailed ?
            <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px]">
              <img
                src={computedThumbnailPreviewSrc}
                alt=""
                className="h-full w-full object-cover"
                onError={() => setMediaLoadFailed(true)}
              />
            </div>
          : <DefaultThumbnail
              contentType={
                content.content_type as
                  | typeof CONTENT_TYPE.IMAGE
                  | typeof CONTENT_TYPE.VIDEO
                  | typeof CONTENT_TYPE.AUDIO
                  | typeof CONTENT_TYPE.URL
              }
              className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px]"
              iconClassName="h-6 w-6"
            />)}
        <div className="min-w-0 flex-1">
          {previewText ?
            <p className="truncate text-sm" title={previewText}>
              {previewText.slice(0, 100)}
              {previewText.length > 100 ? "..." : ""}
            </p>
          : null}
          <p
            className={`text-sm text-foreground-variant ${content.content_type !== CONTENT_TYPE.TEXT && content.content_type !== CONTENT_TYPE.URL ? "text-right" : "mt-2"}`}
          >
            {rapidIdLabel}: {getContentRapidId(content)}
          </p>
        </div>
      </div>

      <ImagePreviewDialog
        isOpen={isImagePreviewOpen}
        onOpenChange={(open) => {
          setIsImagePreviewOpen(open);
          if (!open) setPreviewImageSrc("");
        }}
        imageSrc={previewImageSrc}
      />
      <VideoPreviewDialog
        isOpen={isVideoPreviewOpen}
        onOpenChange={(open) => {
          setIsVideoPreviewOpen(open);
          if (!open) setPreviewVideoSrc("");
        }}
        videoSrc={previewVideoSrc}
      />
      <AudioPreviewDialog
        isOpen={isAudioPreviewOpen}
        onOpenChange={(open) => {
          setIsAudioPreviewOpen(open);
          if (!open) setPreviewAudioSrc("");
        }}
        audioSrc={previewAudioSrc}
      />
    </>
  );
};
