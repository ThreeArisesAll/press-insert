import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { List, RowComponentProps } from "react-window";
import { useSortable, SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useDndMonitor } from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";
import { Content } from "../types";
import { createContent } from "../api/tauri";
import {
  useContentStore,
  useModalStore,
  useAppStore,
  useProjectedDropPlacementStore,
} from "../store";
import {
  clearSelectedContentIdInStores,
  setSelectedContentIdInStores,
  toggleSelectedContentIdInStores,
} from "../store/selectedContentSync";
import { invoke } from "@tauri-apps/api/core";
import { Star, StarFilled, Edit, Trash, MoveIcon } from "./icons";
import { Tooltip, type TooltipProps } from "./Tooltip";
import { MoreContentIndicator, TopContentIndicator } from "./ScrollEdgeIndicators";
import ImagePreviewDialog from "./modals/ImagePreviewDialog";
import VideoPreviewDialog from "./modals/VideoPreviewDialog";
import AudioPreviewDialog from "./modals/AudioPreviewDialog";
import ContentItemAiActions from "./ContentItemAiActions";
import { getContentDisplayId } from "../utils/contentDisplayId";
import { resolveImageSrc } from "../utils/imageSrc";
import { executeContentInsert } from "../utils/insertExecution";
import { insertContentWithPositionShift } from "../utils/contentPlacement";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../hooks/useGlobalKeydown";
import { DEFAULT_AI_ENGINE_CONFIG, type AiEngineConfig } from "../types/ai";
import {
  evaluateStarGroupReorder,
  resolveDestinationIndexFromInsertion,
  sortContentsForDisplay,
} from "../utils/contentReorder";

const DRAG_ROW_GAP = 1;
const DRAG_TEXT_ITEM_HEIGHT = 56;
const DRAG_TEXT_ROW_HEIGHT = DRAG_TEXT_ITEM_HEIGHT + DRAG_ROW_GAP;
const DRAG_IMAGE_ROW_HEIGHT = DRAG_TEXT_ITEM_HEIGHT * 2 + DRAG_ROW_GAP;
const CONTENT_PREVIEW_MAX_LENGTH = 320;
const CONTENT_ITEM_TOOLTIP_MAX_LENGTH = 220;
const CONTENT_ITEM_TOOLTIP_MAX_LINES = 2;

/**
 * Container props type, supporting ref, all standard HTML attributes, and custom data-* attributes
 */
type ContainerProps = React.PropsWithoutRef<React.HTMLAttributes<HTMLDivElement>> &
  React.RefAttributes<HTMLDivElement> & {
    "data-library-id"?: number | string;
    "data-content-item"?: number | string;
    "data-is-dragging"?: string;
    "data-sortable-id"?: string;
  };

/**
 * Content item render configuration
 */
interface ContentItemRenderConfig {
  /** Whether selected */
  isSelected: boolean;
  /** Additional container class name */
  containerClassName?: string;
  /** ID label additional class name */
  idLabelClassName?: string;
  /** Container style */
  style?: React.CSSProperties;
  /** Container props (for passing drag-related props, ref, etc.) */
  containerProps?: ContainerProps;
}

/**
 * Content item action callbacks
 */
interface ContentItemActions {
  onToggleStar: (contentId: number, e: React.MouseEvent) => void;
  onEdit: (contentId: number) => void;
  onMove: (contentId: number) => void;
  onDelete: (contentId: number) => void;
  onApplyAiResult: (contentId: number, nextValue: string) => Promise<void>;
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
}

/**
 * Shared content item UI rendering logic for draggable list items.
 */
interface BaseContentItemProps {
  content: Content;
  config: ContentItemRenderConfig;
  actions: ContentItemActions;
  isStarUpdating?: boolean;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  showActionButtons?: boolean;
  onAiOverlayVisibilityChange?: (open: boolean) => void;
}

interface ContentItemTooltipProps extends Omit<TooltipProps, "children"> {
  enabled: boolean;
  children: React.ReactElement;
}

const ContentItemTooltip: React.FC<ContentItemTooltipProps> = ({
  enabled,
  children,
  content,
  ...tooltipProps
}) => {
  if (!enabled) {
    return children;
  }

  if (typeof content === "string") {
    const normalizedContent = content.trim();
    if (!normalizedContent) {
      return children;
    }

    const truncatedContent = smartTruncate(normalizedContent, {
      maxLength: CONTENT_ITEM_TOOLTIP_MAX_LENGTH,
      maxLines: CONTENT_ITEM_TOOLTIP_MAX_LINES,
      atWordBoundary: true,
    });

    return (
      <Tooltip
        {...tooltipProps}
        content={<span className="content-item-tooltip-text">{truncatedContent}</span>}
      >
        {children}
      </Tooltip>
    );
  }

  return (
    <Tooltip {...tooltipProps} content={content}>
      {children}
    </Tooltip>
  );
};

/**
 * Tooltip for action bar buttons - always enabled regardless of global tooltip setting.
 * Action buttons are functional controls that should always have tooltips available.
 */
interface ActionButtonTooltipProps extends Omit<TooltipProps, "children"> {
  children: React.ReactElement;
}

const ActionButtonTooltip: React.FC<ActionButtonTooltipProps> = ({ children, ...tooltipProps }) => {
  return <Tooltip {...tooltipProps}>{children}</Tooltip>;
};

/**
 * Get content preview text
 */
const getContentPreview = (content: Content): string => {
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
};

/**
 * Smart truncate options
 */
interface SmartTruncateOptions {
  /** Maximum length before truncation */
  maxLength?: number;
  /** Maximum number of lines to display */
  maxLines?: number;
  /** Whether to truncate at word boundaries */
  atWordBoundary?: boolean;
  /** Truncation suffix */
  suffix?: string;
}

/**
 * Smart truncate text at word boundaries with multi-line support
 */
const smartTruncate = (text: string, options: SmartTruncateOptions = {}): string => {
  const { maxLength = 80, maxLines = 1, atWordBoundary = true, suffix = "..." } = options;
  const normalizedText = maxLines <= 1 ? text.replace(/\s+/g, " ").trim() : text;

  // Split by lines and handle multi-line content before length checks.
  // This keeps explicit line breaks meaningful even when the total character
  // count is still short.
  const lines = normalizedText.split("\n");

  // If more lines than maxLines, truncate at line boundary
  if (lines.length > maxLines) {
    const truncatedLines = lines.slice(0, maxLines);
    let result = truncatedLines.join("\n");

    // Ensure total length is within maxLength
    if (result.length > maxLength - suffix.length) {
      return truncateAtBoundary(result, maxLength - suffix.length, atWordBoundary) + suffix;
    }

    return result + suffix;
  }

  // Early return if text is short enough and within line limit
  if (normalizedText.length <= maxLength) {
    return normalizedText;
  }

  // Single line or within line limit, truncate by length
  return truncateAtBoundary(normalizedText, maxLength - suffix.length, atWordBoundary) + suffix;
};

/**
 * Truncate text at a boundary (character or word)
 */
const truncateAtBoundary = (text: string, maxLength: number, atWordBoundary: boolean): string => {
  if (!atWordBoundary) {
    return text.slice(0, maxLength);
  }

  // Find the last word boundary before maxLength
  let truncated = text.slice(0, maxLength);
  const lastSpaceIndex = truncated.lastIndexOf(" ");
  const lastNewlineIndex = truncated.lastIndexOf("\n");
  const lastBoundaryIndex = Math.max(lastSpaceIndex, lastNewlineIndex);

  // Only truncate at boundary if it's not too far back (at least 50% of maxLength)
  if (lastBoundaryIndex > maxLength * 0.5) {
    return text.slice(0, lastBoundaryIndex);
  }

  return truncated;
};

/**
 * Default container class name
 */
const getDefaultContainerClassName = (
  isSelected: boolean,
  contentType: Content["content_type"]
): string => {
  const base =
    "relative flex items-center rounded-l-lg rounded-r-none transition-colors duration-200 perfect-flat";
  const typeBorder =
    contentType === "text"
      ? "border-l-4 border-primary"
      : contentType === "image"
      ? "border-l-4 border-tertiary"
      : contentType === "video"
      ? "border-l-4 border-tertiary"
      : contentType === "audio"
      ? "border-l-4 border-tertiary"
      : "border-l-4 border-tertiary";
  const surfaceState = isSelected
    ? "bg-secondary text-foreground"
    : "bg-surface hover:bg-surface/80";
  return `${base} ${typeBorder} ${surfaceState}`.trim();
};

/**
 * Default ID label class name
 */
const getDefaultIdLabelClassName = (): string => {
  const base =
    "flex-shrink-0 flex items-center justify-center rounded-md text-sm font-semibold px-2 py-1 perfect-flat";
  return `${base} bg-background`;
};

/**
 * Button base class name
 */
const getButtonClassName = (): string => {
  return "flex-shrink-0 p-1 rounded-md transition-all duration-200 bg-transparent hover:text-primary perfect-flat";
};

interface BaseContentItemBodyProps {
  content: Content;
  idLabelClassName: string;
  actions: ContentItemActions;
  isStarUpdating: boolean;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  showActionButtons: boolean;
  onAiOverlayVisibilityChange?: (open: boolean) => void;
}

const BaseContentItemBody: React.FC<BaseContentItemBodyProps> = React.memo(
  ({
    content,
    idLabelClassName,

    actions,
    isStarUpdating,
    showContentItemTooltip,
    aiEngineConfig,
    showActionButtons = true,
    onAiOverlayVisibilityChange,
  }) => {
    const { onToggleStar, onEdit, onMove, onDelete, onApplyAiResult, onSaveAsNewContent } = actions;

    const contentPreview = useMemo(() => getContentPreview(content), [content]);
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
    const [displayImageSrc, setDisplayImageSrc] = useState<string | null>(imageSrc);
    const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(videoSrc);
    const [displayAudioSrc, setDisplayAudioSrc] = useState<string | null>(audioSrc);
    const [displayNoteImageSrc, setDisplayNoteImageSrc] = useState<string | null>(noteImageSrc);
    const [isItemImagePreviewOpen, setIsItemImagePreviewOpen] = useState(false);
    const [previewImageSrc, setPreviewImageSrc] = useState("");
    const [isItemVideoPreviewOpen, setIsItemVideoPreviewOpen] = useState(false);
    const [previewVideoSrc, setPreviewVideoSrc] = useState("");
    const [isItemAudioPreviewOpen, setIsItemAudioPreviewOpen] = useState(false);
    const [previewAudioSrc, setPreviewAudioSrc] = useState("");
    const isMountedRef = useRef(true);
    const videoThumbnailRefs = useRef(new Map<string, HTMLVideoElement>());
    const attemptedImageFallbackRef = useRef(false);
    const attemptedNoteImageFallbackRef = useRef(false);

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
                    <p className="text-sm truncate min-w-0" style={{ lineHeight: "1.25rem" }}>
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
                    <p className="text-sm truncate min-w-0" style={{ lineHeight: "1.25rem" }}>
                      {noteTextPreview}
                    </p>
                  )}
                </div>
              </div>
            ) : content.content_type === "video" ? (
              <div className="flex items-center gap-2 min-w-0">
                {noteTextPreview && (
                  <p className="text-sm truncate min-w-0" style={{ lineHeight: "1.25rem" }}>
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
                    <p className="text-sm truncate min-w-0" style={{ lineHeight: "1.25rem" }}>
                      {noteTextPreview}
                    </p>
                  )}
                </div>
              </div>
            ) : content.content_type === "audio" ? (
              <div className="flex items-center gap-2 min-w-0">
                {noteTextPreview && (
                  <p className="text-sm truncate min-w-0" style={{ lineHeight: "1.25rem" }}>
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
                <p className="text-sm truncate min-w-0" style={{ lineHeight: "1.25rem" }}>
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
                className={`${getButtonClassName()} ${
                  isStarUpdating ? "opacity-50 cursor-not-allowed" : ""
                }`.trim()}
                onClick={(e) => onToggleStar(content.id, e)}
                aria-label={content.is_starred ? "Unstar" : "Star"}
                aria-pressed={content.is_starred}
                disabled={isStarUpdating}
              >
                {content.is_starred ? (
                  <StarFilled className="w-4 h-4 text-tertiary" />
                ) : (
                  <Star className="w-4 h-4" />
                )}
              </button>
            </ActionButtonTooltip>

            {/* Edit button */}
            <ActionButtonTooltip content="Edit">
              <button
                type="button"
                className={getButtonClassName()}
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
                className={getButtonClassName()}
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
              buttonClassName={getButtonClassName()}
              aiEngineConfig={aiEngineConfig}
              onApplyResult={onApplyAiResult}
              onOverlayVisibilityChange={onAiOverlayVisibilityChange}
              onSaveAsNewContent={onSaveAsNewContent}
            />

            {/* Delete button */}
            <ActionButtonTooltip content="Delete">
              <button
                type="button"
                className={getButtonClassName()}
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
      prev.idLabelClassName === next.idLabelClassName &&
      prev.isStarUpdating === next.isStarUpdating &&
      prev.showContentItemTooltip === next.showContentItemTooltip &&
      prev.aiEngineConfig === next.aiEngineConfig &&
      prev.showActionButtons === next.showActionButtons
    );
  }
);

const BaseContentItem: React.FC<BaseContentItemProps> = ({
  content,
  config,
  actions,
  isStarUpdating = false,
  showContentItemTooltip,
  aiEngineConfig,
  showActionButtons = true,
  onAiOverlayVisibilityChange,
}) => {
  const { isSelected, containerClassName, idLabelClassName, style, containerProps = {} } = config;

  // Merge default and custom class names
  const finalContainerClassName = [
    getDefaultContainerClassName(isSelected, content.content_type),
    containerClassName,
  ]
    .filter(Boolean)
    .join(" ");

  const finalIdLabelClassName = [getDefaultIdLabelClassName(), idLabelClassName]
    .filter(Boolean)
    .join(" ");

  // Separate ref and other props
  const { ref, ...restContainerProps } = containerProps || {};

  return (
    <div
      ref={ref}
      style={style}
      className={finalContainerClassName}
      data-content-id={content.id}
      data-is-starred={content.is_starred}
      data-selected={isSelected}
      {...restContainerProps}
    >
      <BaseContentItemBody
        content={content}
        idLabelClassName={finalIdLabelClassName}
        actions={actions}
        isStarUpdating={isStarUpdating}
        showContentItemTooltip={showContentItemTooltip}
        aiEngineConfig={aiEngineConfig}
        showActionButtons={showActionButtons}
        onAiOverlayVisibilityChange={onAiOverlayVisibilityChange}
      />
    </div>
  );
};

/**
 * Sortable content item component (supports same-library sorting and cross-library drag)
 *
 * Uses useSortable to simultaneously support:
 * 1. Sorting within the same library (when over.id is another content item)
 * 2. Cross-library drag (when over.id is in library-{id} format, handled by LibraryDndContext)
 */
interface SortableContentItemProps {
  content: Content;
  libraryId: number;
  isSelected: boolean;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  hideWhileDragging?: boolean;
  onSelect: (contentId: number) => void;
  onMiddleClickInsert: (contentId: number, e: React.MouseEvent) => void;
  onToggleStar: (contentId: number, e: React.MouseEvent) => void;
  onEdit: (contentId: number) => void;
  onMove: (contentId: number) => void;
  onDelete: (contentId: number) => void;
  onApplyAiResult: (contentId: number, nextValue: string) => Promise<void>;
  onAiOverlayVisibilityChange: (sortableId: string, open: boolean) => void;
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
  isStarUpdating?: boolean;
}

const SortableContentItem: React.FC<SortableContentItemProps> = React.memo(
  ({
    content,
    libraryId,
    isSelected,
    showContentItemTooltip,
    aiEngineConfig,
    hideWhileDragging = false,
    onSelect,
    onMiddleClickInsert,
    onToggleStar,
    onEdit,
    onMove,
    onDelete,
    onApplyAiResult,
    onAiOverlayVisibilityChange,
    onSaveAsNewContent,
    isStarUpdating = false,
  }) => {
    // Use combined ID (contentId-libraryId) to support cross-library drag
    const sortableId = `${content.id}-${libraryId}`;

    const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({
      id: sortableId,
      data: {
        content,
        libraryId,
        type: "content",
      },
      transition: null, // Disable sortable transition for lower drag CPU cost
    });

    // Keep dragged item attached to pointer and keep item styling static during drag.
    const style = useMemo<React.CSSProperties>(
      () => ({
        transform:
          isDragging && transform
            ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
            : undefined,
        zIndex: isDragging ? 10 : undefined,
        opacity: isDragging && hideWhileDragging ? 0 : undefined,
        // Keep dragged source row from swallowing pointer hit-tests for rows underneath.
        pointerEvents: isDragging && hideWhileDragging ? "none" : undefined,
        transition: "none",
      }),
      [hideWhileDragging, transform, isDragging]
    );

    // Enter key is handled uniformly by useQuickInsertKeyHandler, not here

    const handleMiddleMouseDown = useCallback(
      (e: React.MouseEvent) => {
        if (e.button !== 1) {
          return;
        }

        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest('button, a, input, textarea, select, [contenteditable="true"]')) {
          return;
        }

        onMiddleClickInsert(content.id, e);
      },
      [content.id, onMiddleClickInsert]
    );

    // Build render configuration
    const config = useMemo<ContentItemRenderConfig>(
      () => ({
        isSelected,
        containerClassName: "h-full cursor-pointer touch-none select-none gap-3 p-3",
        style,
        containerProps: {
          ref: setNodeRef,
          onClick: () => onSelect(content.id),
          onMouseDownCapture: handleMiddleMouseDown,
          "data-library-id": libraryId,
          "data-is-dragging": isDragging.toString(), // For CSS-based opacity control
          "data-sortable-id": sortableId,
          ...attributes,
          ...listeners,
        },
      }),
      [
        attributes,
        content.id,
        handleMiddleMouseDown,
        isDragging,
        isSelected,
        libraryId,
        listeners,
        onSelect,
        setNodeRef,
        style,
      ]
    );

    // Build action callbacks
    const actions = useMemo<ContentItemActions>(
      () => ({
        onToggleStar,
        onEdit,
        onMove,
        onDelete,
        onApplyAiResult,
        onSaveAsNewContent,
      }),
      [onApplyAiResult, onDelete, onEdit, onMove, onToggleStar, onSaveAsNewContent]
    );

    const handleAiOverlayVisibilityChange = useCallback(
      (open: boolean) => {
        onAiOverlayVisibilityChange(sortableId, open);
      },
      [onAiOverlayVisibilityChange, sortableId]
    );

    return (
      <BaseContentItem
        content={content}
        config={config}
        actions={actions}
        isStarUpdating={isStarUpdating}
        showContentItemTooltip={showContentItemTooltip}
        aiEngineConfig={aiEngineConfig}
        onAiOverlayVisibilityChange={handleAiOverlayVisibilityChange}
      />
    );
  },
  (prev, next) => {
    // Compare content by ID and properties, not by reference
    const contentEquals =
      prev.content.id === next.content.id &&
      prev.content.text_value === next.content.text_value &&
      prev.content.image_path === next.content.image_path &&
      prev.content.video_path === next.content.video_path &&
      prev.content.audio_path === next.content.audio_path &&
      prev.content.note_text === next.content.note_text &&
      prev.content.note_image_path === next.content.note_image_path &&
      prev.content.is_starred === next.content.is_starred &&
      prev.content.position === next.content.position;

    // Note: We don't compare function references (onSelect, onToggleStar, etc.)
    // because parent components may not wrap them in useCallback.
    // The actions object is memoized inside this component, so re-renders
    // only occur when content, libraryId, or selection state changes.
    return (
      contentEquals &&
      prev.libraryId === next.libraryId &&
      prev.isSelected === next.isSelected &&
      prev.showContentItemTooltip === next.showContentItemTooltip &&
      prev.aiEngineConfig === next.aiEngineConfig &&
      prev.hideWhileDragging === next.hideWhileDragging &&
      prev.isStarUpdating === next.isStarUpdating
    );
  }
);

interface VirtualizedRowProps {
  sortedContents: Content[];
  libraryId: number;
  activeSortableId: string | null;
  aiOverlayOpenSortableId: string | null;
  selectedContentId: number | null;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  onSelect: (contentId: number) => void;
  onMiddleClickInsert: (contentId: number, e: React.MouseEvent) => void;
  onToggleStar: (contentId: number, e: React.MouseEvent) => void;
  onEdit: (contentId: number) => void;
  onMove: (contentId: number) => void;
  onDelete: (contentId: number) => void;
  onApplyAiResult: (contentId: number, nextValue: string) => Promise<void>;
  onAiOverlayVisibilityChange: (sortableId: string, open: boolean) => void;
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
  updatingStarIds: Set<number>;
}

const VirtualizedContentRow = ({
  index,
  style,
  sortedContents,
  libraryId,
  activeSortableId,
  aiOverlayOpenSortableId,
  selectedContentId,
  showContentItemTooltip,
  aiEngineConfig,
  onSelect,
  onMiddleClickInsert,
  onToggleStar,
  onEdit,
  onMove,
  onDelete,
  onApplyAiResult,
  onAiOverlayVisibilityChange,
  onSaveAsNewContent,
  updatingStarIds,
}: RowComponentProps<VirtualizedRowProps>): React.ReactElement | null => {
  const content = sortedContents[index];
  if (!content) return null;

  const sortableId = `${content.id}-${libraryId}`;
  const shouldHideWhileDragging = activeSortableId === sortableId;
  const isAiOverlayOpenOnRow = aiOverlayOpenSortableId === sortableId;

  return (
    <div
      style={{
        ...style,
        width: "100%",
        boxSizing: "border-box",
        paddingBottom: DRAG_ROW_GAP,
        zIndex: isAiOverlayOpenOnRow ? 80 : style.zIndex,
      }}
    >
      <SortableContentItem
        content={content}
        libraryId={libraryId}
        isSelected={selectedContentId === content.id}
        showContentItemTooltip={showContentItemTooltip}
        aiEngineConfig={aiEngineConfig}
        hideWhileDragging={shouldHideWhileDragging}
        onSelect={onSelect}
        onMiddleClickInsert={onMiddleClickInsert}
        onToggleStar={onToggleStar}
        onEdit={onEdit}
        onMove={onMove}
        onDelete={onDelete}
        onApplyAiResult={onApplyAiResult}
        onAiOverlayVisibilityChange={onAiOverlayVisibilityChange}
        onSaveAsNewContent={onSaveAsNewContent}
        isStarUpdating={updatingStarIds.has(content.id)}
      />
    </div>
  );
};

/**
 * Drag overlay component
 */
interface DragOverlayItemProps {
  content: Content;
  sourceLibraryName?: string;
}

const DragOverlayItem: React.FC<DragOverlayItemProps> = ({ content, sourceLibraryName }) => {
  const getContentPreview = () => {
    if (content.content_type === "text") {
      return content.text_value || "";
    }
    if (content.content_type === "video") {
      return content.note_text || "";
    }
    if (content.content_type === "audio") {
      return content.note_text || "";
    }
    return "[Image]";
  };

  const truncateText = (text: string, maxLength = 50) => {
    if (text.length <= maxLength) return text;
    return text.slice(0, maxLength) + "...";
  };

  return (
    <div className="flex items-center gap-3 p-3 rounded-lg bg-surface border-2 border-secondary">
      <div className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-md text-sm font-semibold bg-surface-variant">
        {getContentDisplayId(content)}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm truncate">
          {content.content_type === "text"
            ? truncateText(getContentPreview())
            : content.content_type === "video"
            ? truncateText(getContentPreview())
            : content.content_type === "audio"
            ? truncateText(getContentPreview())
            : "[Image]"}
        </p>
        {sourceLibraryName && (
          <p className="text-xs text-foreground-variant">From: {sourceLibraryName}</p>
        )}
      </div>
    </div>
  );
};

/**
 * DraggableContentList Component
 * Content list supporting same-library sorting and cross-library drag
 *
 * Hybrid mode:
 * - Drag to library tab = cross-library move (handled by LibraryDndContext)
 * - Drag to other content = same-library sorting (handled internally by this component)
 */
interface DraggableContentListProps {
  contents: Content[];
  libraryId: number;
  aiEngineConfig?: AiEngineConfig;
  height?: number;
  isLoading?: boolean;
  errorMessage?: string | null;
  showContentItemTooltip?: boolean;
}

interface DragPreviewState {
  activeSortableId: string | null;
  overSortableId: string | null;
  pointerClientY: number | null;
  pointerClientX: number | null;
}

interface DropLineState {
  visible: boolean;
  top: number;
  blocked: boolean;
}

interface VirtualInsertionPlacement {
  insertionIndex: number;
}

const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_MAX_STEP_PX = 22;

const getLibraryIdFromSortableId = (sortableId: string | null): number | null => {
  if (!sortableId || !sortableId.includes("-")) {
    return null;
  }

  const parts = sortableId.split("-");
  const parsed = Number(parts[parts.length - 1]);
  return Number.isNaN(parsed) ? null : parsed;
};

const getContentRowHeight = (content: Content): number => {
  if (content.content_type === "image") {
    return DRAG_IMAGE_ROW_HEIGHT;
  }

  if (content.content_type === "video" && content.video_path) {
    return DRAG_IMAGE_ROW_HEIGHT;
  }

  if (content.content_type === "audio" && content.audio_path) {
    return DRAG_IMAGE_ROW_HEIGHT;
  }

  if (content.content_type === "text" && content.note_image_path) {
    return DRAG_IMAGE_ROW_HEIGHT;
  }

  return DRAG_TEXT_ROW_HEIGHT;
};

const blurActiveElement = () => {
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement) {
    activeElement.blur();
  }
};

const getDropLineTopFromInsertionIndex = (
  insertionIndex: number,
  insertionOffsets: number[],
  currentScrollContainer: HTMLDivElement
): number => {
  const clampedIndex = Math.max(0, Math.min(insertionIndex, insertionOffsets.length - 1));
  return insertionOffsets[clampedIndex] - currentScrollContainer.scrollTop;
};

const getPointerClientYFromActivatorEvent = (event: Event | null | undefined): number | null => {
  if (!event) {
    return null;
  }

  const coordinates = getEventCoordinates(event);
  if (!coordinates || Number.isNaN(coordinates.y)) {
    return null;
  }

  return coordinates.y;
};

const getPointerClientXFromActivatorEvent = (event: Event | null | undefined): number | null => {
  if (!event) {
    return null;
  }

  const coordinates = getEventCoordinates(event);
  if (!coordinates || Number.isNaN(coordinates.x)) {
    return null;
  }

  return coordinates.x;
};

const getPointerClientYFromMoveEvent = (
  event: Event | null | undefined,
  deltaY: number | undefined
): number | null => {
  const baseY = getPointerClientYFromActivatorEvent(event);
  if (baseY == null) {
    return null;
  }
  if (typeof deltaY !== "number" || Number.isNaN(deltaY)) {
    return baseY;
  }
  return baseY + deltaY;
};

const getPointerClientXFromMoveEvent = (
  event: Event | null | undefined,
  deltaX: number | undefined
): number | null => {
  const baseX = getPointerClientXFromActivatorEvent(event);
  if (baseX == null) {
    return null;
  }
  if (typeof deltaX !== "number" || Number.isNaN(deltaX)) {
    return baseX;
  }
  return baseX + deltaX;
};

const getVirtualInsertionPlacementFromPointer = (
  pointerClientY: number | null,
  scrollContainerRect: DOMRect,
  scrollTop: number,
  insertionOffsets: number[]
): VirtualInsertionPlacement | null => {
  if (pointerClientY == null) {
    return null;
  }

  const pointerOffsetInContainer = pointerClientY - scrollContainerRect.top;
  const clampedOffset = Math.max(0, Math.min(pointerOffsetInContainer, scrollContainerRect.height));
  const absolutePointerOffset = scrollTop + clampedOffset;
  const maxIndex = insertionOffsets.length - 1;
  if (maxIndex <= 0) {
    return {
      insertionIndex: 0,
    };
  }

  if (absolutePointerOffset <= insertionOffsets[0]) {
    return {
      insertionIndex: 0,
    };
  }

  if (absolutePointerOffset >= insertionOffsets[maxIndex]) {
    return {
      insertionIndex: maxIndex,
    };
  }

  // Find the closest insertion boundary in O(log n).
  let low = 0;
  let high = maxIndex;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (insertionOffsets[mid] < absolutePointerOffset) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  const upperIndex = low;
  const lowerIndex = upperIndex - 1;
  const lowerDistance = Math.abs(absolutePointerOffset - insertionOffsets[lowerIndex]);
  const upperDistance = Math.abs(insertionOffsets[upperIndex] - absolutePointerOffset);
  const insertionIndex = upperDistance <= lowerDistance ? upperIndex : lowerIndex;

  return {
    insertionIndex,
  };
};

const getAutoScrollDelta = (
  pointerClientY: number | null,
  scrollContainerRect: DOMRect
): number => {
  if (pointerClientY == null || scrollContainerRect.height <= 0) {
    return 0;
  }

  const edge = Math.min(AUTO_SCROLL_EDGE_PX, scrollContainerRect.height / 3);
  const distanceToTop = pointerClientY - scrollContainerRect.top;
  const distanceToBottom = scrollContainerRect.bottom - pointerClientY;

  if (distanceToTop < edge) {
    const intensity = Math.max(0, Math.min(1, (edge - distanceToTop) / edge));
    return -Math.max(1, Math.round(intensity * AUTO_SCROLL_MAX_STEP_PX));
  }

  if (distanceToBottom < edge) {
    const intensity = Math.max(0, Math.min(1, (edge - distanceToBottom) / edge));
    return Math.max(1, Math.round(intensity * AUTO_SCROLL_MAX_STEP_PX));
  }

  return 0;
};

export const DraggableContentList: React.FC<DraggableContentListProps> = ({
  contents,
  libraryId,
  aiEngineConfig = DEFAULT_AI_ENGINE_CONFIG,
  height = 600,
  isLoading = false,
  errorMessage = null,
  showContentItemTooltip = false,
}) => {
  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const updateContent = useContentStore((state) => state.updateContent);
  const lastAddedContentId = useContentStore((state) => state.lastAddedContentId);
  const clearLastAddedContentId = useContentStore((state) => state.clearLastAddedContentId);
  const setLastAddedContentId = useContentStore((state) => state.setLastAddedContentId);
  const inputMode = useAppStore((state) => state.inputMode);
  const updateAppContent = useAppStore((state) => state.updateContent);
  const openEditContentModal = useModalStore((state) => state.openEditContentModal);
  const openMoveContentModal = useModalStore((state) => state.openMoveContentModal);
  const openDeleteContentModal = useModalStore((state) => state.openDeleteContentModal);
  const isAnyModalOpen = useModalStore((state) => state.isAnyModalOpen);
  const [dragPreview, setDragPreview] = useState<DragPreviewState>({
    activeSortableId: null,
    overSortableId: null,
    pointerClientY: null,
    pointerClientX: null,
  });
  const [dropLine, setDropLine] = useState<DropLineState>({
    visible: false,
    top: 0,
    blocked: false,
  });

  const setProjectedDropPlacement = useProjectedDropPlacementStore(
    (state) => state.setProjectedDropPlacement
  );
  const clearProjectedDropPlacement = useProjectedDropPlacementStore(
    (state) => state.clearProjectedDropPlacement
  );
  const [updatingStarIds, setUpdatingStarIds] = useState<Set<number>>(new Set());
  const [aiOverlayOpenSortableId, setAiOverlayOpenSortableId] = useState<string | null>(null);
  const [isShiftPressed, setIsShiftPressed] = useState(false);

  const handleAiOverlayVisibilityChange = useCallback((sortableId: string, open: boolean) => {
    setAiOverlayOpenSortableId((previous) => {
      if (open) {
        return sortableId;
      }
      return previous === sortableId ? null : previous;
    });
  }, []);

  const hideDropLine = useCallback(
    (deferClearProjection = false) => {
      setDropLine((prev) => {
        if (!prev.visible) return prev;
        return {
          ...prev,
          visible: false,
        };
      });
      if (deferClearProjection) {
        requestAnimationFrame(() => {
          clearProjectedDropPlacement(libraryId);
        });
        return;
      }
      clearProjectedDropPlacement(libraryId);
    },
    [clearProjectedDropPlacement, libraryId]
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        setIsShiftPressed(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        setIsShiftPressed(false);
      }
    };

    const handleWindowBlur = () => {
      setIsShiftPressed(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, []);

  // Sorting: starred content first, then by position
  const sortedContents = useMemo(() => [...contents].sort(sortContentsForDisplay), [contents]);

  const rowHeights = useMemo(() => sortedContents.map(getContentRowHeight), [sortedContents]);

  const insertionOffsets = useMemo(() => {
    const offsets = new Array<number>(rowHeights.length + 1);
    offsets[0] = 0;
    for (let index = 0; index < rowHeights.length; index += 1) {
      offsets[index + 1] = offsets[index] + rowHeights[index];
    }
    return offsets;
  }, [rowHeights]);

  // Generate sortable ID list
  const sortableIds = useMemo(
    () => sortedContents.map((content) => `${content.id}-${libraryId}`),
    [libraryId, sortedContents]
  );

  const sortableIdToIndex = useMemo(() => {
    const map = new Map<string, number>();
    sortableIds.forEach((id, index) => {
      map.set(id, index);
    });
    return map;
  }, [sortableIds]);
  const contentIdToSortedIndex = useMemo(() => {
    const map = new Map<number, number>();
    sortedContents.forEach((content, index) => {
      map.set(content.id, index);
    });
    return map;
  }, [sortedContents]);

  const dragPreviewRef = useRef(dragPreview);
  useEffect(() => {
    dragPreviewRef.current = dragPreview;
  }, [dragPreview]);

  useDndMonitor({
    onDragStart: (event) => {
      const activeData = event.active.data.current as
        | { type?: string; libraryId?: number }
        | undefined;
      if (activeData?.type !== "content") {
        setDragPreview({
          activeSortableId: null,
          overSortableId: null,
          pointerClientY: null,
          pointerClientX: null,
        });
        hideDropLine();
        return;
      }

      const activeSortableId = String(event.active.id);
      const pointerClientY = getPointerClientYFromActivatorEvent(event.activatorEvent);
      const pointerClientX = getPointerClientXFromActivatorEvent(event.activatorEvent);
      setDragPreview({
        activeSortableId,
        overSortableId: null,
        pointerClientY,
        pointerClientX,
      });
      hideDropLine();
    },
    onDragMove: (event) => {
      const activeData = event.active.data.current as { type?: string } | undefined;
      if (activeData?.type !== "content") return;

      const activeSortableId = String(event.active.id);
      const overId = event.over?.id ? String(event.over.id) : null;
      const pointerClientY = getPointerClientYFromMoveEvent(event.activatorEvent, event.delta?.y);
      const pointerClientX = getPointerClientXFromMoveEvent(event.activatorEvent, event.delta?.x);
      const isSameLibraryContentTarget =
        overId !== null && overId.includes("-") && overId.endsWith(`-${libraryId}`);
      const nextOverSortableId =
        isSameLibraryContentTarget && overId !== activeSortableId ? overId : null;

      setDragPreview((prev) => {
        if (
          prev.activeSortableId === activeSortableId &&
          prev.overSortableId === nextOverSortableId &&
          prev.pointerClientY === pointerClientY &&
          prev.pointerClientX === pointerClientX
        ) {
          return prev;
        }
        return {
          activeSortableId,
          overSortableId: nextOverSortableId,
          pointerClientY,
          pointerClientX,
        };
      });
    },
    onDragEnd: () => {
      setDragPreview({
        activeSortableId: null,
        overSortableId: null,
        pointerClientY: null,
        pointerClientX: null,
      });
      hideDropLine(true);
    },
    onDragCancel: () => {
      setDragPreview({
        activeSortableId: null,
        overSortableId: null,
        pointerClientY: null,
        pointerClientX: null,
      });
      hideDropLine(true);
    },
  });

  const updateDragPointerPosition = useCallback((clientX: number, clientY: number) => {
    if (Number.isNaN(clientX) || Number.isNaN(clientY)) {
      return;
    }
    setDragPreview((prev) => {
      if (!prev.activeSortableId) {
        return prev;
      }
      if (
        prev.pointerClientX != null &&
        prev.pointerClientY != null &&
        Math.abs(prev.pointerClientX - clientX) < 0.5 &&
        Math.abs(prev.pointerClientY - clientY) < 0.5
      ) {
        return prev;
      }
      return {
        ...prev,
        pointerClientX: clientX,
        pointerClientY: clientY,
      };
    });
  }, []);

  useEffect(() => {
    if (!dragPreview.activeSortableId) return;

    const handlePointerMove = (event: PointerEvent) => {
      updateDragPointerPosition(event.clientX, event.clientY);
    };
    const handleMouseMove = (event: MouseEvent) => {
      updateDragPointerPosition(event.clientX, event.clientY);
    };
    const handleTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0] || event.changedTouches[0];
      if (!touch) return;
      updateDragPointerPosition(touch.clientX, touch.clientY);
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("touchmove", handleTouchMove);
    };
  }, [dragPreview.activeSortableId, updateDragPointerPosition]);

  // Keyboard navigation
  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Don't handle if list is empty
      if (sortedContents.length === 0) return;
      if (isAnyModalOpen()) return;

      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isEditableTarget) {
        return;
      }

      const currentSelectedContentId = useContentStore.getState().selectedContentId;
      const currentIndex =
        currentSelectedContentId !== null
          ? contentIdToSortedIndex.get(currentSelectedContentId) ?? -1
          : -1;

      switch (event.key) {
        case "ArrowUp":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (currentIndex === -1) {
            // No selection, select last
            const lastContent = sortedContents[sortedContents.length - 1];
            setSelectedContentIdInStores(lastContent.id);
          } else {
            // Wrap around at the top boundary.
            const prevIndex = (currentIndex - 1 + sortedContents.length) % sortedContents.length;
            const prevContent = sortedContents[prevIndex];
            setSelectedContentIdInStores(prevContent.id);
          }
          break;
        case "ArrowDown":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (currentIndex === -1) {
            // No selection, select first
            const firstContent = sortedContents[0];
            setSelectedContentIdInStores(firstContent.id);
          } else {
            // Wrap around at the bottom boundary.
            const nextIndex = (currentIndex + 1) % sortedContents.length;
            const nextContent = sortedContents[nextIndex];
            setSelectedContentIdInStores(nextContent.id);
          }
          break;
        // Enter key removed - no longer triggers edit, handled by InsertWindow for quick insert
        case "Delete":
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (currentSelectedContentId !== null) {
            openDeleteContentModal(currentSelectedContentId);
          }
          break;
      }
    },
    [sortedContents, isAnyModalOpen, contentIdToSortedIndex, openDeleteContentModal]
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 20 });

  // Scroll container references
  const listRef = useRef<{
    element: HTMLDivElement | null;
    scrollToRow: (config: { index: number; align?: string }) => void;
  }>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null);
  const previousLibraryIdRef = useRef<number | null>(null);
  const resolveActiveScrollContainer = useCallback(() => {
    if (scrollContainer?.isConnected) {
      return scrollContainer;
    }
    const listElement = listRef.current?.element ?? null;
    return listElement?.isConnected ? listElement : null;
  }, [scrollContainer]);

  // Sync scroll container from virtualized list root element.
  useEffect(() => {
    let frameId = 0;
    let retries = 0;
    const maxRetries = 12;
    const libraryChanged = previousLibraryIdRef.current !== libraryId;
    previousLibraryIdRef.current = libraryId;

    // Clear stale container immediately on library switches.
    if (libraryChanged) {
      setScrollContainer((previous) => (previous === null ? previous : null));
    }

    const syncScrollContainer = () => {
      const element = listRef.current?.element ?? null;
      if (element) {
        setScrollContainer((previous) => (previous === element ? previous : element));
        return;
      }

      if (retries >= maxRetries) {
        return;
      }

      retries += 1;
      frameId = requestAnimationFrame(syncScrollContainer);
    };

    frameId = requestAnimationFrame(syncScrollContainer);
    return () => {
      if (frameId) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [libraryId, sortedContents.length]);

  useEffect(() => {
    return () => {
      clearLastAddedContentId();
    };
  }, [libraryId, clearLastAddedContentId]);

  const computeAndApplyDropLine = useCallback(() => {
    const currentDragPreview = dragPreviewRef.current;
    const activeSortableId = currentDragPreview.activeSortableId;
    if (!activeSortableId) {
      hideDropLine();
      return;
    }

    if (isShiftPressed) {
      hideDropLine();
      return;
    }

    const currentScrollContainer = resolveActiveScrollContainer();
    const container = listContainerRef.current;
    if (!currentScrollContainer || !container) {
      return;
    }

    const pointerClientY = currentDragPreview.pointerClientY;
    const scrollContainerRect = currentScrollContainer.getBoundingClientRect();
    const autoScrollDelta = getAutoScrollDelta(pointerClientY, scrollContainerRect);
    if (autoScrollDelta !== 0) {
      const maxScrollTop = Math.max(
        0,
        currentScrollContainer.scrollHeight - currentScrollContainer.clientHeight
      );
      const nextScrollTop = Math.max(
        0,
        Math.min(currentScrollContainer.scrollTop + autoScrollDelta, maxScrollTop)
      );
      if (nextScrollTop !== currentScrollContainer.scrollTop) {
        currentScrollContainer.scrollTop = nextScrollTop;
      }
    }

    const activeIndex = sortableIdToIndex.get(activeSortableId);
    if (activeIndex == null) {
      hideDropLine();
      return;
    }

    const insertionPlacementFromPointer = getVirtualInsertionPlacementFromPointer(
      pointerClientY,
      scrollContainerRect,
      currentScrollContainer.scrollTop,
      insertionOffsets
    );

    let insertionIndex = insertionPlacementFromPointer?.insertionIndex ?? null;
    if (insertionIndex == null) {
      const overSortableId = currentDragPreview.overSortableId;
      const overIndex = overSortableId ? sortableIdToIndex.get(overSortableId) : null;
      if (overIndex != null && overSortableId !== activeSortableId) {
        insertionIndex = activeIndex < overIndex ? overIndex + 1 : overIndex;
      }
    }

    if (insertionIndex == null) {
      hideDropLine();
      return;
    }

    const clampedInsertionIndex = Math.max(0, Math.min(insertionIndex, sortedContents.length));
    const destinationIndex = resolveDestinationIndexFromInsertion(
      clampedInsertionIndex,
      activeIndex,
      sortedContents.length
    );
    const reorderEvaluation = evaluateStarGroupReorder(
      sortedContents,
      activeIndex,
      destinationIndex
    );
    if (!reorderEvaluation) {
      hideDropLine();
      return;
    }

    const projectedInsertionIndex = reorderEvaluation.blocked
      ? reorderEvaluation.boundaryInsertionIndex
      : clampedInsertionIndex;

    const containerRect = container.getBoundingClientRect();
    const scrollContainerOffsetTop = scrollContainerRect.top - containerRect.top;
    const top =
      getDropLineTopFromInsertionIndex(
        projectedInsertionIndex,
        insertionOffsets,
        currentScrollContainer
      ) + scrollContainerOffsetTop;

    setProjectedDropPlacement(libraryId, {
      activeSortableId,
      insertionIndex: projectedInsertionIndex,
    });

    setDropLine((prev) => {
      if (
        prev.visible &&
        prev.blocked === reorderEvaluation.blocked &&
        Math.abs(prev.top - top) < 0.5
      ) {
        return prev;
      }
      return {
        visible: true,
        top,
        blocked: reorderEvaluation.blocked,
      };
    });
  }, [
    clearProjectedDropPlacement,
    hideDropLine,
    libraryId,
    resolveActiveScrollContainer,
    setProjectedDropPlacement,
    sortableIdToIndex,
    insertionOffsets,
    sortedContents,
    isShiftPressed,
  ]);

  // Monitor drag preview and update drop line position
  // Note: We use specific dragPreview properties in dependencies (not the entire object)
  // to avoid excessive re-renders. computeAndApplyDropLine uses dragPreviewRef internally
  // to get the latest values without needing them in the dependency array.
  useEffect(() => {
    if (!dragPreview.activeSortableId) {
      return;
    }

    const activeLibraryId = getLibraryIdFromSortableId(dragPreview.activeSortableId);
    if (activeLibraryId !== libraryId) {
      hideDropLine();
      return;
    }

    computeAndApplyDropLine();

    let frameId = 0;
    let cancelled = false;

    const updateFrame = () => {
      if (cancelled) {
        return;
      }
      computeAndApplyDropLine();
      frameId = requestAnimationFrame(updateFrame);
    };

    frameId = requestAnimationFrame(updateFrame);

    return () => {
      cancelled = true;
      if (frameId) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [
    dragPreview.activeSortableId,
    dragPreview.overSortableId,
    dragPreview.pointerClientY,
    computeAndApplyDropLine,
    hideDropLine,
    libraryId,
  ]);

  useEffect(() => {
    if (!dragPreview.activeSortableId) {
      return;
    }
    const activeLibraryId = getLibraryIdFromSortableId(dragPreview.activeSortableId);
    if (activeLibraryId !== libraryId) {
      return;
    }

    const currentScrollContainer = resolveActiveScrollContainer();
    if (!currentScrollContainer) {
      return;
    }

    const handleScroll = () => {
      computeAndApplyDropLine();
    };

    currentScrollContainer.addEventListener("scroll", handleScroll, { passive: true });
    return () => currentScrollContainer.removeEventListener("scroll", handleScroll);
  }, [
    dragPreview.activeSortableId,
    computeAndApplyDropLine,
    libraryId,
    resolveActiveScrollContainer,
  ]);

  // Scroll to selected item when selection changes
  useEffect(() => {
    if (selectedContentId === null) return;

    const selectedIndex = contentIdToSortedIndex.get(selectedContentId) ?? -1;
    if (selectedIndex === -1) return;

    listRef.current?.scrollToRow({
      index: selectedIndex,
      align: "nearest",
    });
  }, [selectedContentId, contentIdToSortedIndex]);

  useEffect(() => {
    if (lastAddedContentId === null) return;

    const index = contentIdToSortedIndex.get(lastAddedContentId) ?? -1;
    if (index === -1) return;

    listRef.current?.scrollToRow({
      index,
      align: "start",
    });

    clearLastAddedContentId();
  }, [lastAddedContentId, contentIdToSortedIndex, clearLastAddedContentId]);

  // Handle selection
  const handleSelect = useCallback((contentId: number) => {
    const nextSelectedContentId = toggleSelectedContentIdInStores(contentId);
    if (nextSelectedContentId === null) {
      blurActiveElement();
    }
  }, []);

  // Click blank area: clear selected content and focus
  const handleListBackgroundMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("[data-content-id]")) return;

    clearSelectedContentIdInStores();
    blurActiveElement();
  }, []);

  // O(1) content lookup for action handlers
  const contentById = useMemo(() => {
    const map = new Map<number, Content>();
    for (const content of contents) {
      map.set(content.id, content);
    }
    return map;
  }, [contents]);

  // Handle star toggle
  const handleToggleStar = useCallback(
    async (contentId: number, e: React.MouseEvent) => {
      e.stopPropagation();
      let shouldProceed = false;
      setUpdatingStarIds((previous) => {
        if (previous.has(contentId)) {
          return previous;
        }
        const next = new Set(previous);
        next.add(contentId);
        shouldProceed = true;
        return next;
      });

      if (!shouldProceed) {
        return;
      }

      const content = contentById.get(contentId);
      if (!content) {
        setUpdatingStarIds((previous) => {
          if (!previous.has(contentId)) return previous;
          const next = new Set(previous);
          next.delete(contentId);
          return next;
        });
        return;
      }

      try {
        const updated = await invoke<Content>("update_content_starred", {
          input: {
            id: contentId,
            is_starred: !content.is_starred,
          },
        });

        const updates = {
          is_starred: updated.is_starred,
          updated_at: updated.updated_at,
        };

        updateContent(contentId, updates);
        updateAppContent(contentId, updates);
      } catch (error) {
        console.error("Failed to toggle star:", error);
      } finally {
        setUpdatingStarIds((previous) => {
          if (!previous.has(contentId)) return previous;
          const next = new Set(previous);
          next.delete(contentId);
          return next;
        });
      }
    },
    [contentById, updateContent, updateAppContent]
  );

  // Handle edit
  const handleEdit = useCallback(
    (contentId: number) => {
      openEditContentModal(contentId);
    },
    [openEditContentModal]
  );

  // Handle delete
  const handleDelete = useCallback(
    (contentId: number) => {
      openDeleteContentModal(contentId);
    },
    [openDeleteContentModal]
  );

  // Handle move to other library
  const handleMove = useCallback(
    (contentId: number) => {
      openMoveContentModal(contentId);
    },
    [openMoveContentModal]
  );

  const handleApplyAiResult = useCallback(
    async (contentId: number, nextValue: string) => {
      const target = contentById.get(contentId);
      if (!target) {
        throw new Error("Content not found.");
      }

      const nextTextValue = target.content_type === "text" ? nextValue : target.text_value;
      const nextNoteText =
        target.content_type === "text"
          ? target.note_text ?? null
          : nextValue.trim()
          ? nextValue
          : null;

      const updated = await invoke<Content>("update_content", {
        input: {
          id: contentId,
          text_value: nextTextValue,
          image_path: target.image_path ?? null,
          video_path: target.video_path ?? null,
          audio_path: target.audio_path ?? null,
          note_text: nextNoteText,
          note_image_path: target.note_image_path ?? null,
        },
      });

      const updates = {
        text_value: updated.text_value,
        note_text: updated.note_text,
        updated_at: updated.updated_at,
      };

      updateContent(contentId, updates);
      updateAppContent(contentId, updates);
    },
    [contentById, updateContent, updateAppContent]
  );

  // Handle saving AI result as a new content item
  const handleSaveAsNewContent = useCallback(
    async (text: string, libraryId: number) => {
      const newContent = await createContent(
        libraryId,
        "text",
        text,
        null, // imagePath
        null, // noteText
        null, // noteImagePath
        null, // videoPath
        null // audioPath
      );

      const contentStoreState = useContentStore.getState();
      const appStoreState = useAppStore.getState();

      contentStoreState.setContents(
        insertContentWithPositionShift(contentStoreState.contents, newContent)
      );
      appStoreState.setContents(insertContentWithPositionShift(appStoreState.contents, newContent));
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
    },
    [setLastAddedContentId]
  );

  // Middle mouse click on content item behaves like Enter quick insert.
  const handleMiddleClickInsert = useCallback(
    async (contentId: number, e: React.MouseEvent) => {
      if (e.defaultPrevented || inputMode !== "normal") {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      try {
        const content = contentById.get(contentId);
        await executeContentInsert(contentId, { content });
      } catch (error) {
        console.error("[DraggableContentList] Middle click insert failed:", error);
      }
    },
    [contentById, inputMode]
  );

  // Only render SortableContext when there are items to sort
  // This avoids unnecessary React context creation and DnD Kit strategy computation when list is empty
  // Cross-library drag to empty library is handled by LibraryDndContext (parent component)
  const hasItems = sortedContents.length > 0;

  const getRowHeight = useCallback(
    (index: number): number => {
      return rowHeights[index] ?? DRAG_TEXT_ROW_HEIGHT;
    },
    [rowHeights]
  );

  const isHoverSuppressed = dragPreview.activeSortableId !== null;
  const listContainerClassName = `relative w-full${
    isHoverSuppressed ? " content-hover-suppressed" : ""
  }`;

  const rowProps = useMemo<VirtualizedRowProps>(
    () => ({
      sortedContents,
      libraryId,
      activeSortableId: dragPreview.activeSortableId,
      aiOverlayOpenSortableId,
      selectedContentId,
      showContentItemTooltip,
      aiEngineConfig,
      onSelect: handleSelect,
      onMiddleClickInsert: handleMiddleClickInsert,
      onToggleStar: handleToggleStar,
      onEdit: handleEdit,
      onMove: handleMove,
      onDelete: handleDelete,
      onApplyAiResult: handleApplyAiResult,
      onAiOverlayVisibilityChange: handleAiOverlayVisibilityChange,
      onSaveAsNewContent: handleSaveAsNewContent,
      updatingStarIds,
    }),
    [
      sortedContents,
      libraryId,
      dragPreview.activeSortableId,
      aiOverlayOpenSortableId,
      selectedContentId,
      showContentItemTooltip,
      aiEngineConfig,
      handleSelect,
      handleMiddleClickInsert,
      handleToggleStar,
      handleEdit,
      handleMove,
      handleDelete,
      handleApplyAiResult,
      handleAiOverlayVisibilityChange,
      handleSaveAsNewContent,
      updatingStarIds,
    ]
  );

  return (
    <>
      {hasItems ? (
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          <div
            ref={listContainerRef}
            className={listContainerClassName}
            style={{ height }}
            onMouseDownCapture={handleListBackgroundMouseDown}
            data-testid="draggable-content-list-container"
          >
            <List
              key={`library-list-${libraryId}`}
              listRef={listRef}
              defaultHeight={height}
              rowCount={sortedContents.length}
              rowHeight={getRowHeight}
              rowComponent={VirtualizedContentRow}
              rowProps={rowProps}
              overscanCount={2}
              className="scrollbar-hide"
            />

            <TopContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={false} />

            {dropLine.visible && (
              <div
                data-testid="drop-line-indicator"
                className={[
                  "drop-line-indicator",
                  dropLine.blocked ? "drop-line-indicator--blocked" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-blocked={dropLine.blocked ? "true" : "false"}
                style={{
                  top: `${dropLine.top}px`,
                }}
              />
            )}

            {(isLoading || errorMessage) && (
              <div className="absolute top-2 left-2 right-2 z-10 flex flex-col gap-2 pointer-events-none">
                {isLoading && (
                  <div className="flex items-center justify-center py-2 px-3 rounded-lg bg-background/90 text-foreground-variant">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-secondary mr-3"></div>
                    <span>Moving content...</span>
                  </div>
                )}
                {errorMessage && (
                  <div className="bg-destructive/10 border border-destructive text-destructive px-4 py-2 rounded-lg">
                    {errorMessage}
                  </div>
                )}
              </div>
            )}

            {/* Indicator fixed at bottom */}
            <MoreContentIndicator
              scrollContainer={resolveActiveScrollContainer()}
              isEmpty={false}
            />
          </div>
        </SortableContext>
      ) : (
        // Empty state - render without SortableContext to avoid unnecessary overhead
        <div
          className={listContainerClassName}
          style={{ height }}
          onMouseDownCapture={handleListBackgroundMouseDown}
          data-testid="draggable-content-list-container"
        >
          <div
            ref={scrollContainerRef}
            className="w-full overflow-y-auto scrollbar-hide flex flex-col gap-0.5"
            style={{ height }}
          >
            {isLoading && (
              <div className="flex items-center justify-center py-8 text-foreground-variant">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-secondary mr-3"></div>
                <span>Moving content...</span>
              </div>
            )}
            {errorMessage && (
              <div className="bg-destructive/10 border border-destructive text-destructive px-4 py-2 rounded-lg mb-4">
                {errorMessage}
              </div>
            )}
          </div>
          {/* Indicator fixed at bottom */}
          <MoreContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={true} />
        </div>
      )}
    </>
  );
};

// Export components for reuse in non-sortable contexts.
export { DragOverlayItem, BaseContentItem };
