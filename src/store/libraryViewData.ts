import { useMemo } from "react";
import type { Content, ContentId, Library, LibraryId } from "../types";
import { useLibraryStore } from "./useLibraryStore";
import { useContentDataStore } from "./useContentDataStore";

// ============================================================================
// Library View Data (projection helpers)
// ============================================================================

export interface LibraryListDataItem {
  id: string;
  name: string;
  contentCount: number;
  isClipboardHistory: boolean;
}

export interface AppLibraryViewData {
  contentCountByLibrary: Map<LibraryId, number>;
  currentContents: Content[];
  customLibraryCount: number;
  libraryById: Map<LibraryId, Library>;
  libraryListData: LibraryListDataItem[];
}

export function getContentsByLibraryId(contents: Content[], libraryId: LibraryId | null): Content[] {
  if (libraryId === null) {
    return [];
  }
  const scopedContents: Content[] = [];
  for (const content of contents) {
    if (content.library_id === libraryId) {
      scopedContents.push(content);
    }
  }
  return scopedContents;
}

export function buildAppLibraryViewData(
  libraries: Library[],
  contents: Content[],
  selectedLibraryId: number | null,
): AppLibraryViewData {
  const contentCountByLibrary = new Map<LibraryId, number>();
  const currentContents: Content[] = [];

  for (const content of contents) {
    contentCountByLibrary.set(content.library_id, (contentCountByLibrary.get(content.library_id) ?? 0) + 1);
    if (content.library_id === selectedLibraryId) {
      currentContents.push(content);
    }
  }

  const libraryById = new Map<LibraryId, Library>();
  const libraryListData: LibraryListDataItem[] = [];
  let customLibraryCount = 0;

  const sortedLibraries = [...libraries].sort((a, b) => a.position - b.position);

  for (const library of sortedLibraries) {
    libraryById.set(library.id, library);
    if (library.library_type === "custom") {
      customLibraryCount += 1;
    }
    libraryListData.push({
      id: library.id.toString(),
      name: library.name,
      contentCount: contentCountByLibrary.get(library.id) ?? 0,
      isClipboardHistory: library.library_type === "clipboard",
    });
  }

  return { contentCountByLibrary, currentContents, customLibraryCount, libraryById, libraryListData };
}

export function useAppLibraryViewData(): AppLibraryViewData {
  const libraries = useLibraryStore((state) => state.libraries);
  const contents = useContentDataStore((state) => state.contents);
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);

  return useMemo(() => {
    return buildAppLibraryViewData(libraries, contents, selectedLibraryId);
  }, [contents, libraries, selectedLibraryId]);
}
