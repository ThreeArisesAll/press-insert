/**
 * ContentList 内容项主体组件模块
 *
 * 本模块包含 BaseContentItemBody 组件，负责内容项的核心渲染逻辑：
 * - ID 标签显示
 * - 内容预览（图片/视频/音频/文本）
 * - 媒体加载错误处理和 fallback
 * - 预览对话框管理
 * - 操作按钮（收藏/编辑/移动/删除/AI）
 *
 * @module ContentList/ContentItemBody
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { useIsPro, useAppStore } from "../../store/useAppStore";
import { useNotificationStore } from "../../store";
import { Star, StarFilled, Edit, Trash, MoveIcon, MapPin } from "../icons";
import { DefaultThumbnail } from "../DefaultThumbnail";
import ImagePreviewDialog from "../modals/ImagePreviewDialog";
import VideoPreviewDialog from "../modals/VideoPreviewDialog";
import AudioPreviewDialog from "../modals/AudioPreviewDialog";
import AiActions, { resolveAiMenuOptions, type AiActionsHandle } from "../AiActions";
import { getContentRapidId } from "../../utils/contentRapidId";
import { resolveImageSrc } from "../../utils/imageSrc";
import { openExternalUrl } from "../../utils/externalLinks";
import { smartTruncate, truncateNoteText } from "../../utils/textTruncation";
import { playSound } from "../../utils/sound";
import { ContentItemTooltip, ActionButtonTooltip } from "./TooltipComponents";
import {
  CONTENT_PREVIEW_MAX_LENGTH,
  CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
  CONTENT_ITEM_TOOLTIP_MAX_LINES,
} from "./constants";
import type { BaseContentItemBodyProps } from "./types";
import type { Content } from "../../types";

const getButtonClassName = (isSelected = false): string => {
  const hoverState =
    isSelected ? "text-background hover:text-foreground hover:[&_svg]:text-foreground" : "hover:text-primary";
  return `group flex-shrink-0 p-1 rounded-md transition-all duration-200 bg-transparent ${hoverState} perfect-flat`;
};

const CONTEXT_MENU_VIEWPORT_MARGIN_PX = 8;
const CONTEXT_MENU_WIDTH_PX = 176;
const CONTEXT_MENU_FALLBACK_HEIGHT_PX = 180;
const MAX_THUMBNAIL_RETRIES = 2;
const THUMBNAIL_RETRY_DELAY_MS = 2000;

// ============================================================
// BaseContentItemBody
// ============================================================

/**
 * 内容项主体组件（使用 React.memo 优化重渲染）
 *
 * 渲染内容：
 * - ID 标签
 * - 内容预览区域（根据类型显示图片/视频/音频/文本）
 * - 操作按钮栏
 *
 * 优化策略：
 * - 使用 React.memo 自定义比较函数，只在关键属性变化时重渲染
 * - 媒体状态使用独立的 useState，避免父组件重渲染导致状态重置
 * - 回调函数使用 useCallback 稳定引用
 */
export const BaseContentItemBody: React.FC<BaseContentItemBodyProps> = React.memo(
  ({
    content,
    isSelected,
    idLabelClassName,
    actions,
    isStarUpdating,
    showContentItemTooltip,
    aiEngineConfig,
    showActionButtons = true,
    starActionTargetContentIds,
    resolveStarActionLabel,
    onAiOverlayVisibilityChange,
    onContextMenuOpen,
    contentSortMode,
    swapSourceContentIds,
    isSwapSourceStarred,
  }) => {
    const { t } = useI18n();
    const { onToggleStar, onEdit, onInsert, onMove, onDelete, onApplyAiResult, onSaveAsNewContent } = actions;
    const isSwapPending = swapSourceContentIds.length > 0;
    const isSwapSource = swapSourceContentIds.includes(content.id);
    const swapDisabled = isSwapSourceStarred !== null && content.is_starred !== isSwapSourceStarred;
    const previewTextClassName = `text-xs font-medium truncate min-w-0 ${isSelected ? "text-background" : ""}`.trim();
    const noteTextClassName = `text-xs font-medium truncate min-w-0 ${
      isSelected ? "text-foreground" : "text-secondary"
    }`.trim();

    // ============================================================
    // 预览文本计算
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
    const defaultStarActionLabel = useMemo(
      () => resolveStarActionLabel(starActionTargetContentIds),
      [resolveStarActionLabel, starActionTargetContentIds],
    );

    // ============================================================
    // 媒体源解析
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
    // 媒体显示状态（独立管理，避免父组件重渲染影响）
    // ============================================================

    const [displayImageSrc, setDisplayImageSrc] = useState<string | null>(imageSrc);
    const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(videoSrc);
    const [displayAudioSrc, setDisplayAudioSrc] = useState<string | null>(audioSrc);
    const [displayThumbnailSrc, setDisplayThumbnailSrc] = useState<string | null>(thumbnailSrc);
    const [imageLoadFailed, setImageLoadFailed] = useState(false);
    const [thumbnailRetryKey, setThumbnailRetryKey] = useState(0);
    const [isRefreshingThumbnail, setIsRefreshingThumbnail] = useState(false);

    // ============================================================
    // 预览对话框状态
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
    const aiActionsRef = useRef<AiActionsHandle | null>(null);
    const contextMenuAnchorRef = useRef<HTMLDivElement | null>(null);
    const contextMenuRef = useRef<HTMLDivElement | null>(null);
    const contextMenuAiSubmenuRef = useRef<HTMLDivElement | null>(null);
    const rowClickSuppressionTimeoutRef = useRef<number | null>(null);

    // ============================================================
    // Rapid ID 内联编辑
    // ============================================================

    const isPro = useIsPro();
    const [isEditingRapidId, setIsEditingRapidId] = useState(false);
    const [rapidIdInput, setRapidIdInput] = useState("");
    const rapidIdInputRef = useRef<HTMLInputElement>(null);
    const currentRapidId = getContentRapidId(content);
    const MAX_RAPID_ID = 9007199254740991;

    const handleRapidIdClick = useCallback(() => {
      if (!isPro) {
        useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdProFeature"), type: "info" });
        return;
      }
      setRapidIdInput(String(currentRapidId));
      setIsEditingRapidId(true);
    }, [isPro, currentRapidId, t]);

    const handleRapidIdSubmit = useCallback(async () => {
      const trimmed = rapidIdInput.trim();
      const parsed = parseInt(trimmed, 10);

      if (!trimmed || isNaN(parsed) || parsed <= 0 || parsed > MAX_RAPID_ID) {
        useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdInvalid"), type: "error" });
        setRapidIdInput(String(currentRapidId));
        setIsEditingRapidId(false);
        return;
      }

      if (parsed === currentRapidId) {
        setIsEditingRapidId(false);
        return;
      }

      try {
        const updated = await invoke<Content>("update_content_rapid_id", {
          input: { id: content.id, rapid_id: parsed },
        });
        useAppStore
          .getState()
          .updateContent(content.id, { rapid_id: updated.rapid_id, updated_at: updated.updated_at });
        setIsEditingRapidId(false);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        useNotificationStore
          .getState()
          .enqueue({
            message: message.includes("already in use") ? t("editContent.rapidIdInUse", { id: parsed }) : message,
            type: "error",
          });
        setRapidIdInput(String(currentRapidId));
        setIsEditingRapidId(false);
      }
    }, [rapidIdInput, currentRapidId, content.id, t]);

    const handleRapidIdKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          handleRapidIdSubmit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setIsEditingRapidId(false);
        }
      },
      [handleRapidIdSubmit],
    );

    const handleRapidIdBlur = useCallback(() => {
      handleRapidIdSubmit();
    }, [handleRapidIdSubmit]);

    const handleRapidIdInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value.replace(/[^0-9]/g, "");
      if (!raw) {
        setRapidIdInput("");
        return;
      }
      if (raw.length > 16) return;
      const normalized = String(parseInt(raw, 10));
      if (Number(normalized) > MAX_RAPID_ID) return;
      setRapidIdInput(normalized);
    }, []);

    useEffect(() => {
      if (isEditingRapidId && rapidIdInputRef.current) {
        rapidIdInputRef.current.focus();
        rapidIdInputRef.current.select();
      }
    }, [isEditingRapidId]);

    // ============================================================
    // 右键菜单状态
    // ============================================================

    const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);
    const [isContextAiSubmenuOpen, setIsContextAiSubmenuOpen] = useState(false);
    const [contextMenuPosition, setContextMenuPosition] = useState({ left: 0, top: 0 });
    const [contextAiSubmenuPosition, setContextAiSubmenuPosition] = useState({ left: 0, top: 0 });
    const [contextMenuActionContentIds, setContextMenuActionContentIds] = useState<number[]>([]);
    const aiMenuOptions = useMemo(() => resolveAiMenuOptions(aiEngineConfig), [aiEngineConfig]);

    const clampContextMenuCoordinates = useCallback(
      (left: number, top: number, width = CONTEXT_MENU_WIDTH_PX, height = CONTEXT_MENU_FALLBACK_HEIGHT_PX) => {
        const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
        const maxLeft = Math.max(
          CONTEXT_MENU_VIEWPORT_MARGIN_PX,
          viewportWidth - width - CONTEXT_MENU_VIEWPORT_MARGIN_PX,
        );
        const maxTop = Math.max(
          CONTEXT_MENU_VIEWPORT_MARGIN_PX,
          viewportHeight - height - CONTEXT_MENU_VIEWPORT_MARGIN_PX,
        );

        return {
          left: Math.min(Math.max(left, CONTEXT_MENU_VIEWPORT_MARGIN_PX), maxLeft),
          top: Math.min(Math.max(top, CONTEXT_MENU_VIEWPORT_MARGIN_PX), maxTop),
        };
      },
      [],
    );

    const clearRowClickSuppressionTimeout = useCallback(() => {
      if (rowClickSuppressionTimeoutRef.current === null) {
        return;
      }

      window.clearTimeout(rowClickSuppressionTimeoutRef.current);
      rowClickSuppressionTimeoutRef.current = null;
    }, []);

    const clearRowClickSuppression = useCallback(() => {
      clearRowClickSuppressionTimeout();
      const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
      host?.removeAttribute("data-suppress-next-row-click");
    }, [clearRowClickSuppressionTimeout]);

    const suppressNextRowClick = useCallback(
      (options?: { autoClearAfterMs?: number }) => {
        const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
        if (!host) {
          return;
        }

        clearRowClickSuppressionTimeout();
        host.setAttribute("data-suppress-next-row-click", "true");

        if (options?.autoClearAfterMs !== undefined) {
          rowClickSuppressionTimeoutRef.current = window.setTimeout(() => {
            host.removeAttribute("data-suppress-next-row-click");
            rowClickSuppressionTimeoutRef.current = null;
          }, options.autoClearAfterMs);
        }
      },
      [clearRowClickSuppressionTimeout],
    );

    const closeContextMenu = useCallback(
      (options?: { preserveRowClickSuppression?: boolean }) => {
        if (!options?.preserveRowClickSuppression) {
          clearRowClickSuppression();
        }
        setIsContextMenuOpen(false);
        setIsContextAiSubmenuOpen(false);
        setContextMenuActionContentIds([]);
      },
      [clearRowClickSuppression],
    );

    const openContextAiSubmenu = useCallback(() => {
      if (!isContextMenuOpen || !contextMenuRef.current) {
        return;
      }

      const menuRect = contextMenuRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const submenuLeft =
        menuRect.right + CONTEXT_MENU_WIDTH_PX + CONTEXT_MENU_VIEWPORT_MARGIN_PX <= viewportWidth ?
          menuRect.right + 2
        : menuRect.left - CONTEXT_MENU_WIDTH_PX - 2;
      const { left, top } = clampContextMenuCoordinates(submenuLeft, menuRect.top);
      setContextAiSubmenuPosition({ left, top });
      setIsContextAiSubmenuOpen(true);
    }, [clampContextMenuCoordinates, isContextMenuOpen]);

    useEffect(() => {
      if (!isContextMenuOpen || !contextMenuRef.current) {
        return;
      }

      const menuRect = contextMenuRef.current.getBoundingClientRect();
      const nextPosition = clampContextMenuCoordinates(
        menuRect.left,
        menuRect.top,
        menuRect.width || CONTEXT_MENU_WIDTH_PX,
        menuRect.height || CONTEXT_MENU_FALLBACK_HEIGHT_PX,
      );

      setContextMenuPosition((previous) =>
        previous.left === nextPosition.left && previous.top === nextPosition.top ? previous : nextPosition,
      );
    }, [clampContextMenuCoordinates, isContextMenuOpen]);

    useEffect(() => {
      if (!isContextAiSubmenuOpen || !contextMenuRef.current || !contextMenuAiSubmenuRef.current) {
        return;
      }

      const menuRect = contextMenuRef.current.getBoundingClientRect();
      const submenuRect = contextMenuAiSubmenuRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const preferredLeft =
        menuRect.right + submenuRect.width + CONTEXT_MENU_VIEWPORT_MARGIN_PX <= viewportWidth ?
          menuRect.right + 2
        : menuRect.left - submenuRect.width - 2;
      const nextPosition = clampContextMenuCoordinates(
        preferredLeft,
        menuRect.top,
        submenuRect.width || CONTEXT_MENU_WIDTH_PX,
        submenuRect.height || CONTEXT_MENU_FALLBACK_HEIGHT_PX,
      );

      setContextAiSubmenuPosition((previous) =>
        previous.left === nextPosition.left && previous.top === nextPosition.top ? previous : nextPosition,
      );
    }, [clampContextMenuCoordinates, isContextAiSubmenuOpen]);

    // ============================================================
    // Effects: 同步媒体源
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
    // Effects: 清理预览对话框状态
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
        clearRowClickSuppressionTimeout();
        if (thumbnailRetryTimerRef.current !== null) {
          clearTimeout(thumbnailRetryTimerRef.current);
          thumbnailRetryTimerRef.current = null;
        }
      };
    }, [clearRowClickSuppressionTimeout]);

    // 注入缩略图旋转关键帧（不依赖 Tailwind JIT 检测）
    useEffect(() => {
      if (document.getElementById("pi-thumbnail-spin")) {
        return;
      }
      const style = document.createElement("style");
      style.id = "pi-thumbnail-spin";
      style.textContent = `@keyframes pi-thumbnail-spin{to{transform:rotate(360deg)}}`;
      document.head.appendChild(style);
    }, []);

    useEffect(() => {
      if (!showActionButtons) {
        closeContextMenu();
        return;
      }

      const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
      if (!host) {
        return;
      }

      const handleContextMenu = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        suppressNextRowClick();
        const actionContentIds = onContextMenuOpen?.(content.id) ?? [content.id];
        setContextMenuActionContentIds([...actionContentIds]);
        const { left, top } = clampContextMenuCoordinates(event.clientX, event.clientY);
        setContextMenuPosition({ left, top });
        setIsContextAiSubmenuOpen(false);
        setIsContextMenuOpen(true);
      };

      host.addEventListener("contextmenu", handleContextMenu);
      return () => {
        host.removeEventListener("contextmenu", handleContextMenu);
      };
    }, [
      clampContextMenuCoordinates,
      closeContextMenu,
      content.id,
      onContextMenuOpen,
      suppressNextRowClick,
      showActionButtons,
    ]);

    useEffect(() => {
      if (!isContextMenuOpen) {
        return;
      }

      const handlePointerDown = (event: MouseEvent | TouchEvent) => {
        const target = event.target as Node | null;
        if (!target) {
          return;
        }

        if (contextMenuRef.current?.contains(target)) {
          return;
        }
        if (contextMenuAiSubmenuRef.current?.contains(target)) {
          return;
        }

        const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
        closeContextMenu({ preserveRowClickSuppression: Boolean(host && host.contains(target)) });
      };

      const handleEscape = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          closeContextMenu();
        }
      };

      document.addEventListener("mousedown", handlePointerDown);
      document.addEventListener("touchstart", handlePointerDown);
      window.addEventListener("keydown", handleEscape);

      return () => {
        document.removeEventListener("mousedown", handlePointerDown);
        document.removeEventListener("touchstart", handlePointerDown);
        window.removeEventListener("keydown", handleEscape);
      };
    }, [closeContextMenu, isContextMenuOpen]);

    // ============================================================
    // 图片加载错误处理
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
    // 缩略图加载错误处理（带自动重试）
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
        useAppStore.getState().updateContent(content.id, updated);
        setThumbnailRetryKey((k) => k + 1);
        setDisplayThumbnailSrc(thumbnailSrc);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        useNotificationStore.getState().enqueue({ message, type: "error" });
        setIsRefreshingThumbnail(false);
      }
    }, [content.id, content.content_type, content.url_value, thumbnailSrc]);

    const handleThumbnailLoadSuccess = useCallback(() => {
      // 延迟 300ms 再停止旋转，避免 onLoad 与 setState 竞争导致动画瞬间被清掉
      setTimeout(() => {
        if (isMountedRef.current) {
          setIsRefreshingThumbnail(false);
        }
      }, 300);
    }, []);

    // ============================================================
    // 预览对话框打开处理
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
        // Seek a tiny offset to increase chance of rendering a visible first frame.
        videoEl.currentTime = 0.05;
      } catch {
        // Ignore seek failures for formats that don't allow it.
      }
    }, []);

    const contextMenuButtonClassName =
      "block h-8 w-full px-2 text-left text-xs text-foreground transition-colors duration-200 hover:bg-primary perfect-flat";

    const resolveCurrentStarActionLabel = useCallback(() => {
      const targetContentIds =
        contextMenuActionContentIds.length > 0 ? contextMenuActionContentIds : starActionTargetContentIds;

      return resolveStarActionLabel(targetContentIds);
    }, [contextMenuActionContentIds, resolveStarActionLabel, starActionTargetContentIds]);

    const handleContextMenuAction = useCallback(
      (action: "star" | "edit" | "insert" | "move" | "delete", event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        suppressNextRowClick({ autoClearAfterMs: 250 });
        closeContextMenu({ preserveRowClickSuppression: true });

        if (action === "star") {
          onToggleStar(content.id, event, contextMenuActionContentIds);
          return;
        }
        if (action === "edit") {
          onEdit(content.id);
          return;
        }
        if (action === "insert") {
          void onInsert(content.id, contextMenuActionContentIds);
          return;
        }
        if (action === "move") {
          onMove(content.id, contextMenuActionContentIds);
          return;
        }
        onDelete(content.id, contextMenuActionContentIds);
      },
      [closeContextMenu, content.id, contextMenuActionContentIds, onDelete, onEdit, onInsert, onMove, onToggleStar],
    );

    // ============================================================
    // 渲染
    // ============================================================

    return (
      <>
        {/* ID label - displays actual content ID */}
        <div ref={contextMenuAnchorRef} className={idLabelClassName}>
          {isEditingRapidId ?
            <input
              ref={rapidIdInputRef}
              type="text"
              value={rapidIdInput}
              onChange={handleRapidIdInputChange}
              onKeyDown={handleRapidIdKeyDown}
              onBlur={handleRapidIdBlur}
              onFocus={(e) => e.target.select()}
              className="bg-background text-sm text-foreground text-center perfect-flat font-semibold [field-sizing:content]"
              size={Math.max(2, rapidIdInput.length || 1)}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            />
          : <span
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                handleRapidIdClick();
              }}
              title={t("contentItem.clickToEditRapidId")}
            >
              {currentRapidId}
            </span>
          }
        </div>

        {/* Content preview with note support */}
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
                  className="h-full aspect-square rounded-md flex-shrink-0 perfect-flat"
                  aria-label={t("contentItem.clickToPreviewImage")}
                >
                  <img
                    src={displayImageSrc}
                    alt={t("contentItem.imagePreview")}
                    className="h-full aspect-square object-cover rounded-md"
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
                  className="h-full aspect-square rounded-md flex-shrink-0"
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
                  className="group relative h-full aspect-square rounded-md overflow-hidden flex-shrink-0 perfect-flat"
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
                  className="h-full aspect-square rounded-md flex-shrink-0"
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
                  className="group relative h-full aspect-square rounded-md overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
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
                  className="h-full aspect-square rounded-md flex-shrink-0"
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
                  className="group relative h-full aspect-square rounded-md overflow-hidden flex-shrink-0 perfect-flat"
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
                      className="absolute bottom-1 left-1 flex items-center justify-center p-1 rounded-full bg-black/60 text-white hover:bg-black/80 opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        className="h-3 w-3"
                        style={
                          isRefreshingThumbnail ? { animation: "pi-thumbnail-spin 1s linear infinite" } : undefined
                        }
                      >
                        <path d="M1 4v6h6" />
                        <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                      </svg>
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
                  className="group relative h-full aspect-square rounded-md overflow-hidden flex-shrink-0 perfect-flat"
                  aria-label={t("contentItem.clickToOpenUrl")}
                >
                  {content.thumbnail_path ?
                    <div className="relative h-full w-full">
                      <DefaultThumbnail contentType="url" className="h-full w-full" iconClassName="h-8 w-8" />
                      <ActionButtonTooltip content={t("contentItem.refreshThumbnail")}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleThumbnailManualRetry();
                          }}
                          className="absolute bottom-1 left-1 flex items-center justify-center p-1 rounded-full bg-black/60 text-white hover:bg-black/80 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2}
                            className="h-3 w-3"
                            style={
                              isRefreshingThumbnail ? { animation: "pi-thumbnail-spin 1s linear infinite" } : undefined
                            }
                          >
                            <path d="M1 4v6h6" />
                            <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                          </svg>
                        </button>
                      </ActionButtonTooltip>
                    </div>
                  : <DefaultThumbnail contentType="url" className="h-full w-full" iconClassName="h-8 w-8" />}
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

        {showActionButtons && (
          <div className="flex items-center">
            {/* Star button */}
            <ActionButtonTooltip content={defaultStarActionLabel}>
              <button
                type="button"
                className={`${getButtonClassName(isSelected)} ${
                  isStarUpdating ? "opacity-50 cursor-not-allowed" : ""
                }`.trim()}
                onClick={(e) => onToggleStar(content.id, e, starActionTargetContentIds)}
                aria-label={defaultStarActionLabel}
                aria-pressed={content.is_starred}
                disabled={isStarUpdating}
              >
                {content.is_starred ?
                  <StarFilled
                    className={`w-4 h-4 transition-colors duration-200 ${
                      isSelected ?
                        "text-background group-hover:text-foreground"
                      : "text-tertiary group-hover:text-primary"
                    }`.trim()}
                  />
                : <Star className="w-4 h-4" />}
              </button>
            </ActionButtonTooltip>

            {/* Swap position button */}
            {contentSortMode === "manual" && (
              <ActionButtonTooltip
                content={
                  isSwapSource ? t("contentItem.cancelSwap")
                  : isSwapPending ?
                    `${t("contentItem.swapWith")} ...`
                  : t("contentItem.swapPosition")
                }
              >
                <button
                  type="button"
                  className={`${getButtonClassName(isSelected)} ${
                    isSwapSource ? "!bg-tertiary !rounded-full text-background" : ""
                  } ${swapDisabled ? "opacity-50 cursor-not-allowed" : ""}`.trim()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (swapDisabled) {
                      playSound("/sounds/cancel-1.mp3");
                      useNotificationStore
                        .getState()
                        .enqueue({ message: t("contentItem.swapCrossGroupDisabled"), type: "error" });
                      return;
                    }
                    if (isSwapPending && !isSwapSource) {
                      actions.onSwapExecute(content.id);
                    } else {
                      actions.onSwapActivate(content.id);
                    }
                  }}
                  aria-label={t("contentItem.swapPosition")}
                >
                  <MapPin className="w-4 h-4" />
                </button>
              </ActionButtonTooltip>
            )}

            {/* Edit button */}
            <ActionButtonTooltip content={t("contentItem.edit")}>
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit(content.id);
                }}
                aria-label={t("contentItem.edit")}
              >
                <Edit className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>

            {/* Move button */}
            <ActionButtonTooltip content={t("contentItem.moveToLibrary")}>
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(content.id);
                }}
                aria-label={t("contentItem.moveToLibrary")}
              >
                <MoveIcon className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>

            <AiActions
              ref={aiActionsRef}
              content={content}
              buttonClassName={getButtonClassName(isSelected)}
              aiEngineConfig={aiEngineConfig}
              onApplyResult={onApplyAiResult}
              onOverlayVisibilityChange={onAiOverlayVisibilityChange}
              onSaveAsNewContent={onSaveAsNewContent}
            />

            {/* Delete button */}
            <ActionButtonTooltip content={t("contentItem.delete")}>
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(content.id);
                }}
                aria-label={t("contentItem.delete")}
              >
                <Trash className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>
          </div>
        )}

        {isContextMenuOpen &&
          createPortal(
            <>
              <div
                ref={contextMenuRef}
                data-testid="content-item-context-menu"
                data-content-context-menu="true"
                className="fixed z-[1200] w-44 overflow-hidden rounded-xl border border-border/20 bg-surface-variant"
                style={{ left: `${contextMenuPosition.left}px`, top: `${contextMenuPosition.top}px` }}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="overflow-y-auto p-1 scrollbar-hide">
                  <button
                    type="button"
                    className={`${contextMenuButtonClassName} rounded-t-sm`}
                    onClick={(event) => handleContextMenuAction("insert", event)}
                  >
                    {t("contentItem.insert")}
                  </button>
                  <button
                    type="button"
                    className={contextMenuButtonClassName}
                    onClick={(event) => handleContextMenuAction("star", event)}
                  >
                    {resolveCurrentStarActionLabel()}
                  </button>
                  <button
                    type="button"
                    className={contextMenuButtonClassName}
                    onClick={(event) => handleContextMenuAction("edit", event)}
                  >
                    {t("contentItem.edit")}
                  </button>
                  <button
                    type="button"
                    className={contextMenuButtonClassName}
                    onClick={(event) => handleContextMenuAction("move", event)}
                  >
                    {t("contentItem.moveToLibrary")}
                  </button>
                  <button
                    type="button"
                    className={contextMenuButtonClassName}
                    onMouseEnter={openContextAiSubmenu}
                    onMouseLeave={(event) => {
                      const nextTarget = event.relatedTarget as Node | null;
                      if (nextTarget && contextMenuAiSubmenuRef.current?.contains(nextTarget)) {
                        return;
                      }
                      setIsContextAiSubmenuOpen(false);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      openContextAiSubmenu();
                    }}
                    aria-haspopup="menu"
                    aria-expanded={isContextAiSubmenuOpen}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span>{t("contentItem.aiActions")}</span>
                      <span aria-hidden="true">{">"}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`${contextMenuButtonClassName} rounded-b-sm`}
                    onClick={(event) => handleContextMenuAction("delete", event)}
                  >
                    {t("contentItem.delete")}
                  </button>
                </div>
              </div>

              {isContextAiSubmenuOpen && (
                <div
                  ref={contextMenuAiSubmenuRef}
                  data-testid="content-item-context-ai-submenu"
                  data-content-context-menu="true"
                  className="fixed z-[1201] w-44 overflow-hidden rounded-xl border border-border/20 bg-surface-variant"
                  style={{ left: `${contextAiSubmenuPosition.left}px`, top: `${contextAiSubmenuPosition.top}px` }}
                  onMouseDown={(event) => event.stopPropagation()}
                  onMouseLeave={(event) => {
                    const nextTarget = event.relatedTarget as Node | null;
                    if (nextTarget && contextMenuRef.current?.contains(nextTarget)) {
                      return;
                    }
                    setIsContextAiSubmenuOpen(false);
                  }}
                >
                  <div className="overflow-y-auto p-1 scrollbar-hide">
                    {aiMenuOptions.map((option, index) => {
                      const isFirst = index === 0;
                      const isLast = index === aiMenuOptions.length - 1;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          className={`${contextMenuButtonClassName} ${
                            isFirst ? "rounded-t-sm" : ""
                          } ${isLast ? "rounded-b-sm" : ""}`.trim()}
                          onClick={(event) => {
                            event.stopPropagation();
                            suppressNextRowClick({ autoClearAfterMs: 250 });
                            aiActionsRef.current?.runAiActionById(option.id);
                            closeContextMenu({ preserveRowClickSuppression: true });
                          }}
                        >
                          <span className="flex items-center gap-1">
                            <option.icon className="h-4 w-4 shrink-0" />
                            <span className="truncate">{option.label}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>,
            document.body,
          )}
      </>
    );
  },
  (prev, next) => {
    // Compare content by ID and key properties, not by reference
    const tagsEqual =
      prev.content.tags?.length === next.content.tags?.length &&
      (prev.content.tags ?? []).every((tag, i) => tag === next.content.tags?.[i]);
    const contentEquals =
      prev.content.id === next.content.id &&
      prev.content.text_value === next.content.text_value &&
      prev.content.note_text === next.content.note_text &&
      prev.content.image_path === next.content.image_path &&
      prev.content.video_path === next.content.video_path &&
      prev.content.audio_path === next.content.audio_path &&
      prev.content.url_value === next.content.url_value &&
      prev.content.thumbnail_path === next.content.thumbnail_path &&
      prev.content.is_starred === next.content.is_starred &&
      prev.content.updated_at === next.content.updated_at &&
      tagsEqual;

    // Note: We don't compare action function references because they
    // are memoized in the parent component.
    return (
      contentEquals &&
      prev.isSelected === next.isSelected &&
      prev.idLabelClassName === next.idLabelClassName &&
      prev.isStarUpdating === next.isStarUpdating &&
      prev.showContentItemTooltip === next.showContentItemTooltip &&
      prev.aiEngineConfig === next.aiEngineConfig &&
      prev.showActionButtons === next.showActionButtons &&
      prev.starActionTargetContentIds.length === next.starActionTargetContentIds.length &&
      prev.starActionTargetContentIds.every((contentId, index) => {
        return contentId === next.starActionTargetContentIds[index];
      }) &&
      prev.resolveStarActionLabel === next.resolveStarActionLabel &&
      prev.contentSortMode === next.contentSortMode &&
      prev.swapSourceContentIds.length === next.swapSourceContentIds.length &&
      prev.swapSourceContentIds.every((id, i) => id === next.swapSourceContentIds[i]) &&
      prev.isSwapSourceStarred === next.isSwapSourceStarred
    );
  },
);
