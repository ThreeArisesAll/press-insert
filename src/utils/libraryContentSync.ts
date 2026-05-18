import type { Content } from "../types";

export function mergeRefreshedLibrariesContents(
  existingContents: Content[],
  refreshedContents: Content[],
): Content[] {
  const refreshedLibraryIds = new Set(refreshedContents.map((content) => content.library_id));
  if (refreshedLibraryIds.size === 0) {
    return existingContents;
  }

  return existingContents
    .filter((content) => !refreshedLibraryIds.has(content.library_id))
    .concat(refreshedContents);
}
