/**
 * ContentList 类型定义模块
 *
 * 本模块包含 ContentList 及其子组件所需的全部类型定义，
 * 包括 Props 接口、配置类型、状态类型等。
 *
 * @module ContentList/types
 */

import type { Content, ContentId, LibraryId, AiEngineConfig } from "../../types";
import type { TooltipProps } from "../Tooltip";
import type { SortMode } from "../../utils/contentReorder";

// ============================================================
// 组件 Props 类型
// ============================================================

/**
 * Container props type, supporting ref, all standard HTML attributes, and custom data-* attributes
 */
export type ContainerProps = React.PropsWithoutRef<React.HTMLAttributes<HTMLDivElement>> &
  React.RefAttributes<HTMLDivElement> & { "data-library-id"?: number | string; "data-content-item"?: number | string };

/**
 * Content item render configuration
 */
export interface ContentItemRenderConfig {
  /** Whether selected */
  isSelected: boolean;
  /** Additional container class name */
  containerClassName?: string;
  /** ID label additional class name */
  idLabelClassName?: string;
  /** Container style */
  style?: React.CSSProperties;
  /** Container props (for passing ref, etc.) */
  containerProps?: ContainerProps;
}

/**
 * Content item action callbacks
 */
export interface ContentItemActions {
  onToggleStar: (contentId: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => void;
  onEdit: (contentId: ContentId) => void;
  onInsert: (contentId: ContentId, contentIds?: ContentId[]) => Promise<void>;
  onMove: (contentId: ContentId, contentIds?: ContentId[]) => void;
  onDelete: (contentId: ContentId, contentIds?: ContentId[]) => void;
  onApplyAiResult: (contentId: ContentId, nextValue: string) => Promise<void>;
  onSaveAsNewContent?: (text: string, libraryId: LibraryId) => Promise<void>;
  onSwapActivate: (contentId: ContentId) => void;
  onSwapExecute: (targetContentId: ContentId) => void;
}

/**
 * Shared content item UI rendering logic for list items.
 */
export interface BaseContentItemProps {
  content: Content;
  config: ContentItemRenderConfig;
  actions: ContentItemActions;
  isStarUpdating?: boolean;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  showActionButtons?: boolean;
  starActionTargetContentIds: ContentId[];
  resolveStarActionLabel: (contentIds: ContentId[]) => string;
  onAiOverlayVisibilityChange?: (open: boolean) => void;
  onContextMenuOpen?: (contentId: ContentId) => ContentId[];
  contentSortMode: SortMode;
  swapSourceContentIds: ContentId[];
  isSwapSourceStarred: boolean | null;
}

export interface ContentItemTooltipProps extends Omit<TooltipProps, "children"> {
  enabled: boolean;
  children: React.ReactElement;
}

/**
 * Tooltip for action bar buttons - always enabled regardless of global tooltip setting.
 * Action buttons are functional controls that should always have tooltips available.
 */
export interface ActionButtonTooltipProps {
  children: React.ReactElement;
  content: TooltipProps["content"];
  placement?: TooltipProps["placement"];
  delay?: TooltipProps["delay"];
  className?: TooltipProps["className"];
  wrapperClassName?: TooltipProps["wrapperClassName"];
  wrapperStyle?: TooltipProps["wrapperStyle"];
  triggerAnchor?: TooltipProps["triggerAnchor"];
  anchorSelector?: TooltipProps["anchorSelector"];
}

export interface BaseContentItemBodyProps {
  content: Content;
  isSelected: boolean;
  idLabelClassName: string;
  actions: ContentItemActions;
  isStarUpdating: boolean;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  showActionButtons: boolean;
  starActionTargetContentIds: ContentId[];
  resolveStarActionLabel: (contentIds: ContentId[]) => string;
  onAiOverlayVisibilityChange?: (open: boolean) => void;
  onContextMenuOpen?: (contentId: ContentId) => ContentId[];
  contentSortMode: SortMode;
  swapSourceContentIds: ContentId[];
  isSwapSourceStarred: boolean | null;
}

export interface VirtualizedRowProps {
  sortedContents: Content[];
  libraryId: LibraryId;
  aiOverlayOpenContentId: ContentId | null;
  selectedContentId: ContentId | null;
  selectedContentIds: ContentId[];
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  resolveStarActionLabel: (contentIds: ContentId[]) => string;
  onSelect: (contentId: ContentId, event: React.MouseEvent<HTMLDivElement>) => void;
  onMiddleClickInsert: (contentId: ContentId, e: React.MouseEvent) => void;
  onToggleStar: (contentId: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => void;
  onEdit: (contentId: ContentId) => void;
  onInsert: (contentId: ContentId, contentIds?: ContentId[]) => Promise<void>;
  onMove: (contentId: ContentId, contentIds?: ContentId[]) => void;
  onDelete: (contentId: ContentId, contentIds?: ContentId[]) => void;
  onApplyAiResult: (contentId: ContentId, nextValue: string) => Promise<void>;
  onAiOverlayVisibilityChange: (contentId: ContentId, open: boolean) => void;
  onContextMenuOpen?: (contentId: ContentId) => ContentId[];
  onSaveAsNewContent?: (text: string, libraryId: LibraryId) => Promise<void>;
  updatingStarIds: Set<ContentId>;
  contentSortMode: SortMode;
  swapSourceContentIds: ContentId[];
  isSwapSourceStarred: boolean | null;
  onSwapActivate: (contentId: ContentId) => void;
  onSwapExecute: (targetContentId: ContentId) => void;
}

/**
 * ContentList Component
 */
export interface ContentListProps {
  contents: Content[];
  libraryId: LibraryId;
  aiEngineConfig?: AiEngineConfig;
  height?: number;
  isLoading?: boolean;
  errorMessage?: string | null;
  showContentItemTooltip?: boolean;
}
