/**
 * LibraryList 类型定义模块
 *
 * @module LibraryList/types
 */

// ============================================================
// 组件 Props 类型
// ============================================================

/**
 * 简化版 library 接口，用于 LibraryList 组件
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
  onCreateLibrary?: () => void;
  onLibraryContextMenu?: (libraryId: string, event: React.MouseEvent) => void;
  onRenameLibrary?: (libraryId: string) => void;
  onDeleteLibrary?: (libraryId: string) => void;
  onClearLibrary?: () => void;
  onMoveLibraryLeft?: (libraryId: string) => void;
  onMoveLibraryRight?: (libraryId: string) => void;
  /** Called when a library card is clicked during swap mode to move content to that library */
  onMoveToLibrary?: (libraryId: string) => void;
  /** Called when the settings button is clicked */
  onOpenSettings?: () => void;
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
  hasFollowingButtons?: boolean;
}
