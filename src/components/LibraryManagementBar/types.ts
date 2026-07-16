export interface Library {
  id: string;
  name: string;
  contentCount: number;
  isClipboardHistory?: boolean;
}

export interface LibraryManagementBarProps {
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
  onTransferToLibrary?: (libraryId: string) => void;
  onOpenSettings?: () => void;
}

export interface AllLibrariesDropdownProps {
  isOpen: boolean;
  libraries: Library[];
  selectedLibraryId: string;
  onToggle: () => void;
  onSelectLibrary: (libraryId: string) => void;
  hasFollowingButtons?: boolean;
}
