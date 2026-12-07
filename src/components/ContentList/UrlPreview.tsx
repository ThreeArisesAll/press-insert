import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useNotificationStore } from "../../store";
import { captureAndSaveUrlThumbnail, openExternal, updateContentThumbnail } from "../../api";
import { DefaultThumbnail } from "../DefaultThumbnail";
import { Refresh } from "../Icon";
import { Tooltip } from "../Tooltip";
import { resolveMediaSrc } from "../../utils/mediaSrc";
import { errorMessage } from "../../utils/errors";
import { CONTENT_TYPE } from "../../constants/contentType";
import { FadeTruncate } from "./FadeTruncate";
import { ContentMetaLines } from "./ContentMetaLines";
import type { Content } from "../../types";

interface UrlPreviewProps {
  content: Content;
  isSelected: boolean;
}

export const UrlPreview: React.FC<UrlPreviewProps> = ({ content, isSelected }) => {
  const { t } = useI18n();

  const previewTextClassName = `text-xs min-w-0 ${isSelected ? "text-background" : ""}`.trim();

  const thumbnailSrc = useMemo(() => {
    if (!content.thumbnail_path) return null;
    return resolveMediaSrc(content.thumbnail_path);
  }, [content.thumbnail_path]);

  const [displayThumbnailSrc, setDisplayThumbnailSrc] = useState<string | null>(thumbnailSrc);
  const [isRefreshingThumbnail, setIsRefreshingThumbnail] = useState(false);

  useEffect(() => {
    setDisplayThumbnailSrc(thumbnailSrc);
    setIsRefreshingThumbnail(false);
  }, [thumbnailSrc]);

  // ponytail: no auto-retry on load error — a missing thumbnail is a
  // persistent state (file moved/deleted), not a transient network blip.
  // Retrying the same URL just spams 404s. The manual refresh button below
  // re-captures the screenshot; find-lost-files relocates moved files.
  const handleThumbnailLoadError = useCallback(() => {
    setDisplayThumbnailSrc(null);
    setIsRefreshingThumbnail(false);
  }, []);

  const handleThumbnailManualRetry = useCallback(async () => {
    if (content.content_type !== CONTENT_TYPE.URL || !content.url_value) {
      return;
    }
    setIsRefreshingThumbnail(true);
    try {
      const savedPath = await captureAndSaveUrlThumbnail(content.url_value);
      const updated = await updateContentThumbnail(content.id, savedPath);
      useContentDataStore.getState().updateContent(content.id, updated);
    } catch (error) {
      const message = errorMessage(error);
      useNotificationStore.getState().enqueue({ message, type: "error" });
      setIsRefreshingThumbnail(false);
    }
  }, [content.id, content.content_type, content.url_value]);

  const handleThumbnailLoadSuccess = useCallback(() => {
    setIsRefreshingThumbnail(false);
  }, []);

  const handleOpenUrl = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!content.url_value) {
        return;
      }
      openExternal(content.url_value);
    },
    [content.url_value],
  );

  const refreshButton = (
    <Tooltip content={t("contentItem.refreshThumbnail")} wrapperClassName="absolute bottom-1 right-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleThumbnailManualRetry();
        }}
        disabled={isRefreshingThumbnail}
        className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-foreground/40 text-background leading-none transition-colors duration-200 hover:bg-primary disabled:opacity-40 disabled:cursor-not-allowed perfect-flat"
      >
        <span
          className={`inline-flex h-3.5 w-3.5 items-center justify-center ${isRefreshingThumbnail ? "pi-thumbnail-spin" : ""}`}
        >
          <Refresh className="h-3.5 w-3.5" />
        </span>
      </button>
    </Tooltip>
  );

  return (
    <>
      {displayThumbnailSrc ?
        <div className="flex items-center gap-3 h-full">
          <button
            type="button"
            onClick={handleOpenUrl}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="group relative h-full aspect-square rounded-sm overflow-hidden flex-shrink-0 perfect-flat"
            aria-label={t("contentItem.clickToOpenUrl")}
          >
            <img
              src={displayThumbnailSrc}
              alt={content.url_value || ""}
              className="block h-full w-full object-cover bg-background"
              loading="lazy"
              onLoad={handleThumbnailLoadSuccess}
              onError={handleThumbnailLoadError}
            />
            {refreshButton}
          </button>
          <div className="min-w-0 flex-1 space-y-0.5">
            {content.url_value && <FadeTruncate text={content.url_value} className={previewTextClassName} />}
            <ContentMetaLines
              noteText={content.note_text || ""}
              rapidAlias={content.rapid_alias}
              isSelected={isSelected}
              content={content}
            />
          </div>
        </div>
      : <div className="flex items-center gap-3 h-full">
          <button
            type="button"
            onClick={handleOpenUrl}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="group relative h-full aspect-square rounded-sm overflow-hidden flex-shrink-0 perfect-flat"
            aria-label={t("contentItem.clickToOpenUrl")}
          >
            <div className="relative h-full w-full">
              <DefaultThumbnail contentType={CONTENT_TYPE.URL} className="h-full w-full" iconClassName="h-8 w-8" />
              {refreshButton}
            </div>
          </button>
          <div className="min-w-0 flex-1 space-y-0.5">
            {content.url_value && <FadeTruncate text={content.url_value} className={previewTextClassName} />}
            <ContentMetaLines
              noteText={content.note_text || ""}
              rapidAlias={content.rapid_alias}
              isSelected={isSelected}
              content={content}
            />
          </div>
        </div>
      }
    </>
  );
};
