import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CONTENT_TYPE } from "../../../constants/contentType";
import type { Content } from "../../../types";
import { resolveImageSrc } from "../../../utils/imageSrc";
import { getContentRapidId } from "../../../utils/contentRapidId";
import { DefaultThumbnail } from "../../DefaultThumbnail";
import { useI18n } from "../../../i18n";
import FilePreviewDialog from "../FilePreviewDialog";
import { getPreviewCategory } from "../../../utils/filePreview";
import { openExternalUrl } from "../../../utils/externalLinks";

export interface ContentPreviewCardProps {
  content: Content;
  previewText: string;
  rapidIdLabel: string;
}

export const ContentPreviewCard: React.FC<ContentPreviewCardProps> = ({ content, previewText, rapidIdLabel }) => {
  const { t } = useI18n();
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewSrc, setPreviewSrc] = useState("");
  const [mediaLoadFailed, setMediaLoadFailed] = useState(false);
  const [fileExists, setFileExists] = useState<boolean | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setMediaLoadFailed(false);
  }, [content]);

  useEffect(() => {
    if (content.content_type !== CONTENT_TYPE.FILE || !content.file_path) {
      setFileExists(null);
      return;
    }
    let cancelled = false;
    invoke<boolean>("check_file_exists", { input: { file_path: content.file_path } })
      .then((exists) => {
        if (!cancelled) setFileExists(exists);
      })
      .catch(() => {
        if (!cancelled) setFileExists(false);
      });
    return () => {
      cancelled = true;
    };
  }, [content.content_type, content.file_path]);

  const handleVideoLoadedMetadata = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.currentTime > 0) {
      return;
    }
    try {
      videoEl.currentTime = 0.05;
    } catch {}
  }, []);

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

  const handleOpenUrl = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!content.url_value) return;
      openExternalUrl(content.url_value);
    },
    [content.url_value],
  );

  return (
    <>
      <div className="flex items-center gap-3">
        {content.content_type !== CONTENT_TYPE.TEXT &&
          (content.content_type === CONTENT_TYPE.FILE && fileExists === false ?
            <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-sm bg-background perfect-flat">
              <DefaultThumbnail
                contentType={content.content_type}
                className="h-full w-full opacity-40"
                iconClassName="h-6 w-6"
              />
            </div>
          : computedFilePreviewSrc && !mediaLoadFailed && filePreviewCategory === "image" ?
            <button
              type="button"
              onClick={handleOpenPreview}
              className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-sm perfect-flat"
              aria-label={t("contentItem.clickToPreviewFile")}
            >
              <img
                src={computedFilePreviewSrc}
                alt=""
                className="h-full w-full object-cover bg-background"
                onError={() => setMediaLoadFailed(true)}
              />
            </button>
          : computedFilePreviewSrc && !mediaLoadFailed && filePreviewCategory === "video" ?
            <button
              type="button"
              onClick={handleOpenPreview}
              className="group relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-sm perfect-flat"
              aria-label={t("contentItem.clickToPreviewFile")}
            >
              <video
                ref={videoRef}
                src={computedFilePreviewSrc}
                muted
                playsInline
                preload="metadata"
                className="h-full w-full object-cover bg-background"
                onLoadedMetadata={handleVideoLoadedMetadata}
                onError={() => setMediaLoadFailed(true)}
              />
              <span
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                aria-hidden="true"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black text-white transition-colors duration-400 group-hover:text-primary">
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
          : computedFilePreviewSrc && !mediaLoadFailed && filePreviewCategory === "audio" ?
            <button
              type="button"
              onClick={handleOpenPreview}
              className="group relative h-12 w-12 rounded-sm overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-600 to-black perfect-flat"
              aria-label={t("contentItem.clickToPreviewFile")}
            >
              <span
                aria-hidden="true"
                className="absolute inset-[10%] rounded-full border border-white/10 bg-[radial-gradient(circle,_rgba(255,255,255,0.15)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.75)75%,_rgba(0,0,0,0.95)_100%)]"
              />
              <span
                aria-hidden="true"
                className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-600/50 to-zinc-700/10"
              />
              <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                <span className="h-3 w-3 rounded-full bg-zinc-100/90 ring-2 ring-zinc-900" />
              </span>
              <span
                data-testid="audio-thumbnail-play-icon"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black text-white transition-colors duration-400 group-hover:text-primary">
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
            <button
              type="button"
              onClick={handleOpenUrl}
              className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-sm perfect-flat"
              aria-label={t("contentItem.clickToOpenUrl")}
            >
              <img
                src={computedThumbnailPreviewSrc}
                alt=""
                className="h-full w-full object-cover bg-background"
                onError={() => setMediaLoadFailed(true)}
              />
            </button>
          : content.content_type === CONTENT_TYPE.URL ?
            <button
              type="button"
              onClick={handleOpenUrl}
              className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-sm bg-background perfect-flat"
              aria-label={t("contentItem.clickToOpenUrl")}
            >
              <DefaultThumbnail contentType={content.content_type} className="h-full w-full" iconClassName="h-6 w-6" />
            </button>
          : <button
              type="button"
              onClick={handleOpenPreview}
              className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-sm bg-background perfect-flat"
              aria-label={t("contentItem.clickToPreviewFile")}
            >
              <DefaultThumbnail contentType={content.content_type} className="h-full w-full" iconClassName="h-6 w-6" />
            </button>)}
        <div className="min-w-0 flex-1">
          {previewText ?
            <p className="truncate text-sm" title={previewText}>
              {previewText.slice(0, 100)}
              {previewText.length > 100 ? "..." : ""}
            </p>
          : null}
          <p
            className={`text-sm text-foreground-variant ${content.content_type !== CONTENT_TYPE.TEXT && content.content_type !== CONTENT_TYPE.URL ? "text-right" : "mt-1"}`}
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
        systemFilePath={content.file_path || ""}
      />
    </>
  );
};
