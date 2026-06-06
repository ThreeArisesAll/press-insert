import type { Content } from "../types";

/**
 * Merge refreshed library contents into the existing contents list.
 * Removes any existing contents whose library_id appears in the refreshed set,
 * then appends the refreshed contents. If the refreshed set is empty, returns
 * the existing contents unchanged.
 *
 * @param existingContents - The current list of contents.
 * @param refreshedContents - Freshly fetched contents that should replace any existing entries from the same libraries.
 * @returns A new array with stale library entries removed and refreshed contents appended.
 */
export function mergeRefreshedLibrariesContents(existingContents: Content[], refreshedContents: Content[]): Content[] {
  const refreshedLibraryIds = new Set(refreshedContents.map((content) => content.library_id));
  if (refreshedLibraryIds.size === 0) {
    return existingContents;
  }

  return existingContents.filter((content) => !refreshedLibraryIds.has(content.library_id)).concat(refreshedContents);
}
