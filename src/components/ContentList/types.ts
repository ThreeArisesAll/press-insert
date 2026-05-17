/**
 * ContentList 类型定义模块
 *
 * 本模块包含 ContentList 及其子组件所需的全部类型定义，
 * 包括 Props 接口、配置类型、状态类型等。
 *
 * @module ContentList/types
 */

import type { Content, AiEngineConfig } from "../../types";
import type { TooltipProps } from "../Tooltip";

// ============================================================
// 组件 Props 类型
// ============================================================

/**
 * Container props type, supporting ref, all standard HTML attributes, and custom data-* attributes
 */
export type ContainerProps = React.PropsWithoutRef<React.HTMLAttributes<HTMLDivElement>> &
  React.RefAttributes<HTMLDivElement> & {
    "data-library-id"?: number | string;
    "data-content-item"?: number | string;
    "data-is-dragging"?: string;
    "data-drag-selection-active"?: string;
    "data-sortable-id"?: string;
  };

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
  /** Container props (for passing drag-related props, ref, etc.) */
  containerProps?: ContainerProps;
}

/**
 * Content item action callbacks
 */
export interface ContentItemActions {
  onToggleStar: (contentId: number, e: React.MouseEvent, contentIds?: number[]) => void;
  onEdit: (contentId: number) => void;
  onInsert: (contentId: number, contentIds?: number[]) => Promise<void>;
  onMove: (contentId: number, contentIds?: number[]) => void;
  onDelete: (contentId: number, contentIds?: number[]) => void;
  onApplyAiResult: (contentId: number, nextValue: string) => Promise<void>;
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
}

/**
 * Shared content item UI rendering logic for draggable list items.
 */
export interface BaseContentItemProps {
  content: Content;
  config: ContentItemRenderConfig;
  actions: ContentItemActions;
  isStarUpdating?: boolean;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  showActionButtons?: boolean;
  starActionTargetContentIds: number[];
  resolveStarActionLabel: (contentIds: number[]) => string;
  onAiOverlayVisibilityChange?: (open: boolean) => void;
  onContextMenuOpen?: (contentId: number) => number[];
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
  starActionTargetContentIds: number[];
  resolveStarActionLabel: (contentIds: number[]) => string;
  onAiOverlayVisibilityChange?: (open: boolean) => void;
  onContextMenuOpen?: (contentId: number) => number[];
}

/**
 * Sortable content item component (supports same-library sorting and cross-library drag)
 *
 * Uses useSortable to simultaneously support:
 * 1. Sorting within the same library (when over.id is another content item)
 * 2. Cross-library drag (when over.id is in library-{id} format, handled by LibraryDndContext)
 */
export interface SortableContentItemProps {
  content: Content;
  libraryId: number;
  isSelected: boolean;
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  starActionTargetContentIds: number[];
  resolveStarActionLabel: (contentIds: number[]) => string;
  hideWhileDragging?: boolean;
  isInActiveDragSelection?: boolean;
  onSelect: (contentId: number, event: React.MouseEvent<HTMLDivElement>) => void;
  onMiddleClickInsert: (contentId: number, e: React.MouseEvent) => void;
  onToggleStar: (contentId: number, e: React.MouseEvent, contentIds?: number[]) => void;
  onEdit: (contentId: number) => void;
  onInsert: (contentId: number, contentIds?: number[]) => Promise<void>;
  onMove: (contentId: number, contentIds?: number[]) => void;
  onDelete: (contentId: number, contentIds?: number[]) => void;
  onApplyAiResult: (contentId: number, nextValue: string) => Promise<void>;
  onAiOverlayVisibilityChange: (sortableId: string, open: boolean) => void;
  onContextMenuOpen?: (contentId: number) => number[];
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
  isStarUpdating?: boolean;
}

export interface VirtualizedRowProps {
  sortedContents: Content[];
  libraryId: number;
  activeSortableId: string | null;
  aiOverlayOpenSortableId: string | null;
  activeDragSelectionContentIds: number[];
  selectedContentId: number | null;
  selectedContentIds: number[];
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  resolveStarActionLabel: (contentIds: number[]) => string;
  onSelect: (contentId: number, event: React.MouseEvent<HTMLDivElement>) => void;
  onMiddleClickInsert: (contentId: number, e: React.MouseEvent) => void;
  onToggleStar: (contentId: number, e: React.MouseEvent, contentIds?: number[]) => void;
  onEdit: (contentId: number) => void;
  onInsert: (contentId: number, contentIds?: number[]) => Promise<void>;
  onMove: (contentId: number, contentIds?: number[]) => void;
  onDelete: (contentId: number, contentIds?: number[]) => void;
  onApplyAiResult: (contentId: number, nextValue: string) => Promise<void>;
  onAiOverlayVisibilityChange: (sortableId: string, open: boolean) => void;
  onContextMenuOpen?: (contentId: number) => number[];
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
  updatingStarIds: Set<number>;
  isSortable: boolean;
}

/**
 * Drag overlay component
 */
export interface DragOverlayItemProps {
  content: Content;
  sourceLibraryName?: string;
}

/**
 * ContentList Component
 * Content list supporting same-library sorting and cross-library drag
 *
 * Hybrid mode:
 * - Drag to library tab = cross-library move (handled by LibraryDndContext)
 * - Drag to other content = same-library sorting (handled internally by this component)
 */
export interface ContentListProps {
  contents: Content[];
  libraryId: number;
  aiEngineConfig?: AiEngineConfig;
  height?: number;
  isLoading?: boolean;
  errorMessage?: string | null;
  showContentItemTooltip?: boolean;
}

// ============================================================
// 内部状态类型
// ============================================================

export interface DragPreviewState {
  activeSortableId: string | null;
  overSortableId: string | null;
  pointerClientY: number | null;
  pointerClientX: number | null;
}

export interface DropLineState {
  visible: boolean;
  top: number;
  blocked: boolean;
}

export interface VirtualInsertionPlacement {
  insertionIndex: number;
}
