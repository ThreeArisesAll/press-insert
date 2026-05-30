/**
 * LibraryList 类型定义模块
 *
 * 本模块包含 LibraryList 组件及其子组件所需的全部类型定义，
 * 包括 Props 接口、运行时状态类型、拖拽相关类型等。
 *
 * @module LibraryList/types
 */

import type { Library as LibraryType } from "../../types";

// ============================================================
// 组件 Props 类型
// ============================================================

/**
 * 简化版 library 接口，用于 LibraryList 组件
 *
 * 注意：此组件使用 string ID 以兼容 @dnd-kit 的 sortable context，
 * 该 context 需要稳定的 string 标识符。全局 Library 类型使用 number ID。
 * 类型转换在组件边界处进行。
 */
export interface Library {
  id: string;
  name: string;
  contentCount: number;
  isClipboardHistory?: boolean;
}

export interface LibraryListProps {
  libraries: Library[];
  selectedLibraryId: string;
  onSelectLibrary: (libraryId: string) => void;
  onReorder: (libraries: LibraryType[]) => void;
  onCreateLibrary?: () => void;
  onLibraryContextMenu?: (libraryId: string, event: React.MouseEvent) => void;
  onRenameLibrary?: (libraryId: string) => void;
  onDeleteLibrary?: (libraryId: string) => void;
  onClearLibrary?: () => void;
}

// ============================================================
// SortableLibraryItem 类型
// ============================================================

/**
 * SortableLibraryItem 组件的 Props
 *
 * 使用 useSortable 参与父级 DndContext 的 sortable context。
 * 内部的 DroppableLibraryZone 允许内容项被拖放到此 library 中。
 */
export interface SortableLibraryItemProps {
  library: Library;
  isSelected: boolean;
  disableHoverStyle?: boolean;
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onRename?: () => void;
  onDelete?: () => void;
  registerItemNode: (libraryId: string, node: HTMLDivElement | null) => void;
  /** 拖拽源 library ID（用于高亮有效放置目标） */
  dragSourceLibraryId: number | null;
  /** 内容拖拽期间悬停的 library ID */
  dragOverLibraryId: number | null;
}

// ============================================================
// AllLibrariesDropdown 类型
// ============================================================

export interface AllLibrariesDropdownProps {
  isOpen: boolean;
  libraries: Library[];
  selectedLibraryId: string;
  onToggle: () => void;
  onSelectLibrary: (libraryId: string) => void;
  onCreateLibrary?: () => void;
}

// ============================================================
// 拖拽运行时状态类型
// ============================================================

/**
 * 内容拖拽运行时状态
 */
export interface ContentDragRuntime {
  sourceLibraryId: number | null;
  pointerClientX: number | null;
  pointerClientY: number | null;
}

/**
 * Library 拖拽运行时状态
 */
export interface LibraryDragRuntime {
  activeLibraryId: string | null;
  dragCenterX: number | null;
  pointerClientX: number | null;
  pointerToCenterOffsetX: number | null;
}

/**
 * Library 拖拽预览状态
 */
export interface LibraryDragPreview {
  activeLibraryId: string | null;
  insertionIndex: number | null;
  visible?: boolean;
}

/**
 * Library 拖拽放置线状态
 */
export interface LibraryDropLine {
  visible: boolean;
  left: number;
}

// ============================================================
// DnD Event 数据类型
// ============================================================

/**
 * DnD 事件中的 active.data.current 类型
 */
export interface DndActiveData {
  type?: string;
  libraryId?: number;
}
