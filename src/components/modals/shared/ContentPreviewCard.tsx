import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import type { Content } from "../../../types";
import { resolveImageSrc } from "../../../utils/imageSrc";
import { getContentRapidId } from "../../../utils/contentRapidId";
import { DefaultThumbnail } from "../../DefaultThumbnail";
import { useI18n } from "../../../i18n";
import FilePreviewDialog from "../FilePreviewDialog";
import { getPreviewCategory } from "../../../utils/filePreview";

export interface ContentPreviewCardProps {
  content: Content;
  previewText: string;
  rapidIdLabel: string;
}

/**
 * ContentPreviewCard Component
 *
 * Renders a compact content preview card showing:
 * - Media thumbnail (file/url) with preview dialog triggers
 * - Truncated text preview (for text/url content types)
 * - Rapid ID display
 *
 * Manages its own media preview dialog state internally.
 * Used by DeleteContentModal and MoveContentModal.
 */
export const ContentPreviewCard: React.FC<ContentPreviewCardProps> = ({ content, previewText, rapidIdLabel }) => {
  const { t } = useI18n();
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewSrc, setPreviewSrc] = useState("");
  const [mediaLoadFailed, setMediaLoadFailed] = useState(false);

  // Reset media load state when content changes
  useEffect(() => {
    setMediaLoadFailed(false);
  }, [content]);

  const computedFilePreviewSrc = useMemo(() => {
    if (content.content_type !== CONTENT_TYPE.FILE || !content.file_path) return null;
    return resolveImageSrc(content.file_path);
  }, [content]);

  const computedThumbnailPreviewSrc = useMemo(() => {
    if (content.content_type !== CONTENT_TYPE.URL || !content.thumbnail_path) return null;
    return resolveImageSrc(content.thumbnail_path);
  }, [content]);

  const filePreviewCategory = useMemo(() => {
    if (content.content_type !== CONTENT_TYPE.FILE || !content.file_path) return null;
    return getPreviewCategory(content.file_path);
  }, [content]);

  const handleOpenPreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!computedFilePreviewSrc) return;
      setPreviewSrc(computedFilePreviewSrc);
      setIsPreviewOpen(true);
    },
    [computedFilePreviewSrc],
  );

  return (
    <>
      <div className="flex items-center gap-3">
        {content.content_type !== CONTENT_TYPE.TEXT &&
          (computedFilePreviewSrc && !mediaLoadFailed && filePreviewCategory === "image" ?
            <button
              type="button"
              onClick={handleOpenPreview}
              className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] perfect-flat"
              aria-label={t("contentItem.clickToPreviewFile")}
            >
              <img
                src={computedFilePreviewSrc}
                alt=""
                className="h-full w-full object-cover"
                onError={() => setMediaLoadFailed(true)}
              />
            </button>
          : computedFilePreviewSrc && !mediaLoadFailed && filePreviewCategory === "video" ?
            <button
              type="button"
              onClick={handleOpenPreview}
              className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] bg-black perfect-flat"
              aria-label={t("contentItem.clickToPreviewFile")}
            >
              <video
                src={computedFilePreviewSrc}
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
          : computedFilePreviewSrc && !mediaLoadFailed && filePreviewCategory === "audio" ?
            <button
              type="button"
              onClick={handleOpenPreview}
              className="group relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
              aria-label={t("contentItem.clickToPreviewFile")}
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
              contentType={content.content_type}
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

      <FilePreviewDialog
        isOpen={isPreviewOpen}
        onOpenChange={(open) => {
          setIsPreviewOpen(open);
          if (!open) setPreviewSrc("");
        }}
        filePath={previewSrc}
      />
    </>
  );
};
