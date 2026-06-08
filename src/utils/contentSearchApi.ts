/**
 * Search contents by query string across one or all libraries.
 * Uses frontend-side filtering via filterContentsForSearch.
 */

import type { Content, LibraryId } from "../types";
import { getContents } from "../api/contents";
import { getLibraries } from "../api/libraries";
import { filterContentsForSearch, getSearchResultsSortMode } from "./contentSearch";

export async function searchContents(query: string, libraryId?: LibraryId): Promise<Content[]> {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) {
    return [];
  }

  if (libraryId !== undefined) {
    const libraryContents = await getContents(libraryId);
    return filterContentsForSearch(
      libraryContents,
      {
        query: normalizedQuery,
        scope: "current",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: libraryId,
        matchRapidId: true,
      },
      new Map(),
      { mode: getSearchResultsSortMode("current") },
    );
  }

  const libraries = await getLibraries();
  const libraryNamesById = new Map(libraries.map((library) => [library.id, library.name]));
  const libraryOrderById = new Map(libraries.map((library) => [library.id, library.position]));
  const contentChunks = await Promise.all(libraries.map((library) => getContents(library.id)));

  return filterContentsForSearch(
    contentChunks.flat(),
    {
      query: normalizedQuery,
      scope: "global",
      contentTypes: [],
      selectedTags: [],
      selectedLibraryId: null,
      matchRapidId: true,
    },
    libraryNamesById,
    { libraryOrderById, mode: getSearchResultsSortMode("global") },
  );
}
