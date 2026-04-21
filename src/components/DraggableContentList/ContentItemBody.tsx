/**
 * DraggableContentList 内容项主体组件模块
 *
 * 本模块包含 BaseContentItemBody 组件，负责内容项的核心渲染逻辑：
 * - ID 标签显示
 * - 内容预览（图片/视频/音频/文本）
 * - 媒体加载错误处理和 fallback
 * - 预览对话框管理
 * - 操作按钮（收藏/编辑/移动/删除/AI）
 *
 * @module DraggableContentList/ContentItemBody
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Star, StarFilled, Edit, Trash, MoveIcon } from "../icons";
import ImagePreviewDialog from "../modals/ImagePreviewDialog";
import VideoPreviewDialog from "../modals/VideoPreviewDialog";
import AudioPreviewDialog from "../modals/AudioPreviewDialog";
import ContentItemAiActions from "../ContentItemAiActions";
import { getContentDisplayId } from "../../utils/contentDisplayId";
import { resolveImageSrc } from "../../utils/imageSrc";
import { smartTruncate } from "../../utils/textTruncation";
import { ContentItemTooltip, ActionButtonTooltip } from "./TooltipComponents";
import { getButtonClassName } from "./dragUtils";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { BaseContentItemBodyProps } from "./types";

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
    onAiOverlayVisibilityChange,
  }) => {
    const { onToggleStar, onEdit, onMove, onDelete, onApplyAiResult, onSaveAsNewContent } = actions;
    const previewTextClassName = `text-xs font-medium truncate min-w-0 ${
      isSelected ? "text-background" : ""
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
      return "[Image]";
    }, [content]);

    const truncatedPreview = useMemo(
      () =>
        smartTruncate(contentPreview, {
          maxLength: CONTENT_PREVIEW_MAX_LENGTH,
          maxLines: 1,
          atWordBoundary: true,
        }),
      [contentPreview]
    );
    const noteTextPreview = useMemo(
      () =>
        smartTruncate(content.note_text || "", {
          maxLength: CONTENT_PREVIEW_MAX_LENGTH,
          maxLines: 1,
          atWordBoundary: true,
        }),
      [content.note_text]
    );
    const contentItemTooltipContent = useMemo(() => {
      if (content.content_type === "text") {
        return contentPreview.trim();
      }
      return (content.note_text || "").trim();
    }, [content.content_type, contentPreview, content.note_text]);
    const shouldShowCardTooltip = showContentItemTooltip && contentItemTooltipContent.length > 0;

    // ============================================================
    // 媒体源解析
    // ============================================================

    const imageSrc = useMemo(() => {
      if (!content.image_path) return null;
      return resolveImageSrc(content.image_path);
    }, [content.image_path]);
    const noteImageSrc = useMemo(() => {
      if (!content.note_image_path) return null;
      return resolveImageSrc(content.note_image_path);
    }, [content.note_image_path]);
    const videoSrc = useMemo(() => {
      if (!content.video_path) return null;
      return resolveImageSrc(content.video_path);
    }, [content.video_path]);
    const audioSrc = useMemo(() => {
      if (!content.audio_path) return null;
      return resolveImageSrc(content.audio_path);
    }, [content.audio_path]);
    const hasFullHeightMediaPreview = useMemo(
      () =>
        (content.content_type === "image" && Boolean(content.image_path)) ||
        (content.content_type === "video" && Boolean(content.video_path)) ||
        (content.content_type === "audio" && Boolean(content.audio_path)) ||
        (content.content_type === "text" && Boolean(content.note_image_path)),
      [
        content.content_type,
        content.image_path,
        content.video_path,
        content.audio_path,
        content.note_image_path,
      ]
    );

    // ============================================================
    // 媒体显示状态（独立管理，避免父组件重渲染影响）
    // ============================================================

    const [displayImageSrc, setDisplayImageSrc] = useState<string | null>(imageSrc);
    const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(videoSrc);
    const [displayAudioSrc, setDisplayAudioSrc] = useState<string | null>(audioSrc);
    const [displayNoteImageSrc, setDisplayNoteImageSrc] = useState<string | null>(noteImageSrc);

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
    const attemptedNoteImageFallbackRef = useRef(false);

    // ============================================================
    // Effects: 同步媒体源
    // ============================================================

    useEffect(() => {
      attemptedImageFallbackRef.current = false;
      setDisplayImageSrc(imageSrc);
    }, [imageSrc]);
    useEffect(() => {
      setDisplayVideoSrc(videoSrc);
    }, [videoSrc]);
    useEffect(() => {
      setDisplayAudioSrc(audioSrc);
    }, [audioSrc]);
    useEffect(() => {
      attemptedNoteImageFallbackRef.current = false;
      setDisplayNoteImageSrc(noteImageSrc);
    }, [noteImageSrc]);

    // ============================================================
    // Effects: 清理预览对话框状态
    // ============================================================

    useEffect(() => {
      if (
        previewImageSrc &&
        previewImageSrc !== (displayImageSrc || "") &&
        previewImageSrc !== (displayNoteImageSrc || "")
      ) {
        setIsItemImagePreviewOpen(false);
        setPreviewImageSrc("");
      }
    }, [previewImageSrc, displayImageSrc, displayNoteImageSrc]);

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
      };
    }, []);

    // ============================================================
    // 图片加载错误处理
    // ============================================================

    const handleImageLoadError = useCallback(async () => {
      if (!content.image_path || attemptedImageFallbackRef.current) {
        return;
      }

      attemptedImageFallbackRef.current = true;
      try {
        const fallbackDataUrl = await invoke<string>("read_content_image_data_url", {
          input: {
            image_path: content.image_path,
          },
        });
        if (isMountedRef.current && fallbackDataUrl) {
          setDisplayImageSrc(fallbackDataUrl);
        }
      } catch (error) {
        console.error("Failed to load image fallback data URL:", error);
      }
    }, [content.image_path]);

    const handleNoteImageLoadError = useCallback(async () => {
      if (!content.note_image_path || attemptedNoteImageFallbackRef.current) {
        return;
      }

      attemptedNoteImageFallbackRef.current = true;
      try {
        const fallbackDataUrl = await invoke<string>("read_content_image_data_url", {
          input: {
            image_path: content.note_image_path,
          },
        });
        if (isMountedRef.current && fallbackDataUrl) {
          setDisplayNoteImageSrc(fallbackDataUrl);
        }
      } catch (error) {
        console.error("Failed to load note image fallback data URL:", error);
      }
    }, [content.note_image_path]);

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

    // ============================================================
    // 渲染
    // ============================================================

    return (
      <>
        {/* ID label - displays actual content ID */}
        <div className={idLabelClassName}>{getContentDisplayId(content)}</div>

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
            {content.content_type === "image" && displayImageSrc ? (
              <div className="flex items-center gap-2 h-full">
                <button
                  type="button"
                  onClick={(e) => handleOpenImagePreview(e, displayImageSrc)}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="h-full aspect-square rounded-md flex-shrink-0 perfect-flat"
                  aria-label="Open content image preview"
                >
                  <img
                    src={displayImageSrc}
                    alt="Content preview"
                    className="h-full aspect-square object-cover rounded-md"
                    loading="lazy"
                    onError={handleImageLoadError}
                  />
                </button>
                <div className="min-w-0 flex-1">
                  {noteTextPreview && (
                    <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                      {noteTextPreview}
                    </p>
                  )}
                </div>
              </div>
            ) : content.content_type === "video" && displayVideoSrc ? (
              <div className="flex items-center gap-2 h-full">
                <button
                  type="button"
                  onClick={(e) => handleOpenVideoPreview(e, displayVideoSrc)}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="group relative h-full aspect-square rounded-md overflow-hidden flex-shrink-0 perfect-flat"
                  aria-label="Open content video preview"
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
                    <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                      {noteTextPreview}
                    </p>
                  )}
                </div>
              </div>
            ) : content.content_type === "video" ? (
              <div className="flex items-center gap-2 min-w-0">
                {noteTextPreview && (
                  <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {noteTextPreview}
                  </p>
                )}
              </div>
            ) : content.content_type === "audio" && displayAudioSrc ? (
              <div className="flex items-center gap-2 h-full">
                <button
                  type="button"
                  onClick={(e) => handleOpenAudioPreview(e, displayAudioSrc)}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="group relative h-full aspect-square rounded-md overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
                  aria-label="Open content audio preview"
                >
                  <span
                    aria-hidden="true"
                    className="absolute inset-[10%] rounded-full border border-white/10 bg-[radial-gradient(circle,_rgba(255,255,255,0.25)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.85)_70%,_rgba(0,0,0,0.95)_100%)]"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-500/50 to-zinc-700/10"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 flex items-center justify-center"
                  >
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
                    <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                      {noteTextPreview}
                    </p>
                  )}
                </div>
              </div>
            ) : content.content_type === "audio" ? (
              <div className="flex items-center gap-2 min-w-0">
                {noteTextPreview && (
                  <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                    {noteTextPreview}
                  </p>
                )}
              </div>
            ) : (
              <div
                className={`flex items-center gap-2 min-w-0 ${
                  displayNoteImageSrc ? "h-full" : ""
                }`.trim()}
              >
                {displayNoteImageSrc && (
                  <button
                    type="button"
                    onClick={(e) => handleOpenImagePreview(e, displayNoteImageSrc)}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="h-full aspect-square rounded-md flex-shrink-0 perfect-flat"
                    aria-label="Open note image preview"
                  >
                    <img
                      src={displayNoteImageSrc}
                      alt="Note preview"
                      className="h-full aspect-square object-cover rounded-md"
                      loading="lazy"
                      onError={handleNoteImageLoadError}
                    />
                  </button>
                )}
                <p className={previewTextClassName} style={{ lineHeight: "1.25rem" }}>
                  {truncatedPreview}
                </p>
              </div>
            )}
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
            <ActionButtonTooltip content={content.is_starred ? "Unstar" : "Star"}>
              <button
                type="button"
                className={`${getButtonClassName(isSelected)} ${
                  isStarUpdating ? "opacity-50 cursor-not-allowed" : ""
                }`.trim()}
                onClick={(e) => onToggleStar(content.id, e)}
                aria-label={content.is_starred ? "Unstar" : "Star"}
                aria-pressed={content.is_starred}
                disabled={isStarUpdating}
              >
                {content.is_starred ? (
                  <StarFilled
                    className={`w-4 h-4 ${
                      isSelected ? "text-background group-hover:text-foreground" : "text-tertiary"
                    }`.trim()}
                  />
                ) : (
                  <Star className="w-4 h-4" />
                )}
              </button>
            </ActionButtonTooltip>

            {/* Edit button */}
            <ActionButtonTooltip content="Edit">
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit(content.id);
                }}
                aria-label="Edit"
              >
                <Edit className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>

            {/* Move button */}
            <ActionButtonTooltip content="Move to Another Library">
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(content.id);
                }}
                aria-label="Move to another library"
              >
                <MoveIcon className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>

            <ContentItemAiActions
              content={content}
              buttonClassName={getButtonClassName(isSelected)}
              aiEngineConfig={aiEngineConfig}
              onApplyResult={onApplyAiResult}
              onOverlayVisibilityChange={onAiOverlayVisibilityChange}
              onSaveAsNewContent={onSaveAsNewContent}
            />

            {/* Delete button */}
            <ActionButtonTooltip content="Delete">
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(content.id);
                }}
                aria-label="Delete"
              >
                <Trash className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>
          </div>
        )}
      </>
    );
  },
  (prev, next) => {
    // Compare content by ID and key properties, not by reference
    const contentEquals =
      prev.content.id === next.content.id &&
      prev.content.text_value === next.content.text_value &&
      prev.content.note_text === next.content.note_text &&
      prev.content.note_image_path === next.content.note_image_path &&
      prev.content.image_path === next.content.image_path &&
      prev.content.video_path === next.content.video_path &&
      prev.content.audio_path === next.content.audio_path &&
      prev.content.is_starred === next.content.is_starred;

    // Note: We don't compare action function references because they
    // are memoized in the parent component (SortableContentItem).
    return (
      contentEquals &&
      prev.isSelected === next.isSelected &&
      prev.idLabelClassName === next.idLabelClassName &&
      prev.isStarUpdating === next.isStarUpdating &&
      prev.showContentItemTooltip === next.showContentItemTooltip &&
      prev.aiEngineConfig === next.aiEngineConfig &&
      prev.showActionButtons === next.showActionButtons
    );
  }
);
