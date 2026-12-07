import type { Content, ContentId, LibraryId, AiEngineConfig } from "../../types";
import type { SortMode } from "../../utils/contentReorder";

// ============================================================
// Component Props Types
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
  /** Whether this card is the active single-focus / keyboard cursor item */
  isFocused?: boolean;
  /** Whether rendered inside the 2-column split card grid */
  isGridCard?: boolean;
  /** Whether another dragged card is currently hovering over this card */
  isDragOver?: boolean;
  /** 1-based selection sequence order (#1, #2...) when multi-selected */
  selectionOrder?: number;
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
  onDelete: (contentId: ContentId, contentIds?: ContentId[]) => void;
  onDuplicate: (contentId: ContentId, contentIds?: ContentId[]) => Promise<void>;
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
}

export interface ContentItemTooltipProps {
  enabled: boolean;
  content: string | React.ReactNode;
  children: React.ReactElement;
}

export interface BaseContentItemBodyProps {
  content: Content;
  isSelected: boolean;
  selectionOrder?: number;
  idLabelClassName: string;
  actions: ContentItemActions;
  isStarUpdating: boolean;
  aiEngineConfig: AiEngineConfig;
  showActionButtons: boolean;
  starActionTargetContentIds: ContentId[];
  resolveStarActionLabel: (contentIds: ContentId[]) => string;
  onAiOverlayVisibilityChange?: (open: boolean) => void;
  onContextMenuOpen?: (contentId: ContentId) => ContentId[];
  contentSortMode: SortMode;
  swapSourceContentIds: ContentId[];
}

export interface VirtualizedRowProps {
  sortedContents: Content[];
  libraryId: LibraryId;
  aiOverlayOpenContentId: ContentId | null;
  selectedContentId: ContentId | null;
  focusContentId?: ContentId | null;
  selectedContentIds: ContentId[];
  showContentItemTooltip: boolean;
  aiEngineConfig: AiEngineConfig;
  resolveStarActionLabel: (contentIds: ContentId[]) => string;
  onSelect: (contentId: ContentId, event: React.MouseEvent<HTMLDivElement>) => void;
  onMiddleClickInsert: (contentId: ContentId, e: React.MouseEvent) => void;
  onToggleStar: (contentId: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => void;
  onEdit: (contentId: ContentId) => void;
  onInsert: (contentId: ContentId, contentIds?: ContentId[]) => Promise<void>;
  onDelete: (contentId: ContentId, contentIds?: ContentId[]) => void;
  onDuplicate: (contentId: ContentId, contentIds?: ContentId[]) => Promise<void>;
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
  onDragDropReorder?: (sourceIds: ContentId[], targetContentId: ContentId) => void;
  isGridCard?: boolean;
}

/**
 * ContentList Component
 */
export interface ContentListProps {
  contents: Content[];
  libraryId: LibraryId;
  aiEngineConfig?: AiEngineConfig;
  height?: number;
  containerWidth?: number;
  isLoading?: boolean;
  errorMessage?: string | null;
  showContentItemTooltip?: boolean;
}
