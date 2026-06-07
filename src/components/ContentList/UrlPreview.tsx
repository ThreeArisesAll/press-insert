import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useNotificationStore } from "../../store";
import { DefaultThumbnail } from "../DefaultThumbnail";
import { Refresh } from "../icons";
import { ActionButtonTooltip } from "./TooltipComponents";
import { resolveImageSrc } from "../../utils/imageSrc";
import { openExternalUrl } from "../../utils/externalLinks";
import { smartTruncate } from "../../utils/textTruncation";
import { CONTENT_TYPE } from "../../constants/contentType";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { Content } from "../../types";

const MAX_THUMBNAIL_RETRIES = 2;
const THUMBNAIL_RETRY_DELAY_MS = 2000;

interface UrlPreviewProps {
  content: Content;
  isSelected: boolean;
}

export const UrlPreview: React.FC<UrlPreviewProps> = ({ content, isSelected }) => {
  const { t } = useI18n();

  const previewTextClassName = `text-xs font-medium truncate min-w-0 ${isSelected ? "text-background" : ""}`.trim();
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

  const thumbnailSrc = useMemo(() => {
    if (!content.thumbnail_path) return null;
    return resolveImageSrc(content.thumbnail_path);
  }, [content.thumbnail_path]);

  const [displayThumbnailSrc, setDisplayThumbnailSrc] = useState<string | null>(thumbnailSrc);
  const [thumbnailRetryKey, setThumbnailRetryKey] = useState(0);
  const [isRefreshingThumbnail, setIsRefreshingThumbnail] = useState(false);

  const isMountedRef = useRef(true);
  const thumbnailRetryCountRef = useRef(0);
  const thumbnailRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (thumbnailRetryTimerRef.current !== null) {
        clearTimeout(thumbnailRetryTimerRef.current);
        thumbnailRetryTimerRef.current = null;
      }
    };
  }, []);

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
    if (content.content_type !== CONTENT_TYPE.URL || !content.url_value) {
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

  const refreshButton = (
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
            isRefreshingThumbnail ? { display: "block", animation: "pi-thumbnail-spin 1s linear infinite" } : undefined
          }
        >
          <Refresh className="h-3 w-3" />
        </span>
      </button>
    </ActionButtonTooltip>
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
            {refreshButton}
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
      : <div className="flex items-center gap-3 h-full">
          <button
            type="button"
            onClick={handleOpenUrl}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="group relative h-full aspect-square rounded-[8px] overflow-hidden flex-shrink-0 perfect-flat"
            aria-label={t("contentItem.clickToOpenUrl")}
          >
            <div className="relative h-full w-full">
              <DefaultThumbnail contentType={CONTENT_TYPE.URL} className="h-full w-full" iconClassName="h-8 w-8" />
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
      }
    </>
  );
};
