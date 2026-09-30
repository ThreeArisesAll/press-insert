import type { Content, LibraryId } from "../types";

export function mergeRefreshedLibrariesContents(
  existingContents: Content[],
  refreshedContents: Content[],
  libraryIds: LibraryId[] = refreshedContents.map((content) => content.library_id),
): Content[] {
  const refreshedLibraryIds = new Set(libraryIds);
  if (refreshedLibraryIds.size === 0) {
    return existingContents;
  }

  return existingContents.filter((content) => !refreshedLibraryIds.has(content.library_id)).concat(refreshedContents);
}
