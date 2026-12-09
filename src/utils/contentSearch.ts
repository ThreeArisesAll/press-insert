import { CONTENT_TYPE } from "../constants/contentType";
import type { Content } from "../types";
import { compareContentPosition, compareContentStarGroup } from "./contentReorder";
import { getContentRapidId } from "./contentRapidId";
import { matchesTextOrPinyin } from "./pinyinMatch";
import { normalizeTag } from "./tags";

export type SearchScope = "global" | "current";
export type SearchContentType = Content["content_type"];
export type SearchResultsSortMode = "current-library-manual" | "global-search-recent";
const SEARCH_CONTENT_TYPE_VALUES: SearchContentType[] = [CONTENT_TYPE.TEXT, CONTENT_TYPE.URL, CONTENT_TYPE.FILE];

function normalizeSearchContentTypes(contentTypes: SearchContentType[] | null | undefined): SearchContentType[] {
  if (!Array.isArray(contentTypes)) {
    return [];
  }

  const seen = new Set<SearchContentType>();
  const normalized: SearchContentType[] = [];

  for (const contentType of contentTypes) {
    if (!SEARCH_CONTENT_TYPE_VALUES.includes(contentType) || seen.has(contentType)) {
      continue;
    }
    seen.add(contentType);
    normalized.push(contentType);
  }

  return normalized;
}

export interface ContentSearchFilters {
  query: string;
  scope: SearchScope;
  contentTypes: SearchContentType[];
  selectedTags: string[];
  selectedLibraryId: number | null;
  matchRapidId?: boolean;
  matchRapidAlias?: boolean;
  matchNote?: boolean;
}

export interface ContentSearchSortContext {
  libraryOrderById?: Map<number, number>;
  mode?: SearchResultsSortMode;
}

export function getSearchResultsSortMode(scope: SearchScope): SearchResultsSortMode {
  return scope === "current" ? "current-library-manual" : "global-search-recent";
}

function normalizeUpdatedAt(updatedAt: number): number {
  return updatedAt > 9_999_999_999 ? Math.floor(updatedAt / 1000) : updatedAt;
}

export function sortContentsForSearchResults(a: Content, b: Content, context: ContentSearchSortContext = {}): number {
  const mode = context.mode ?? "global-search-recent";
  const starGroupOrder = compareContentStarGroup(a, b);
  if (starGroupOrder !== 0) {
    return starGroupOrder;
  }

  if (mode === "global-search-recent") {
    const updatedAtOrder = normalizeUpdatedAt(b.updated_at) - normalizeUpdatedAt(a.updated_at);
    if (updatedAtOrder !== 0) {
      return updatedAtOrder;
    }

    if (context.libraryOrderById) {
      const fallbackOrder = Number.MAX_SAFE_INTEGER;
      const libraryOrder =
        (context.libraryOrderById.get(a.library_id) ?? fallbackOrder) -
        (context.libraryOrderById.get(b.library_id) ?? fallbackOrder);
      if (libraryOrder !== 0) {
        return libraryOrder;
      }

      const libraryIdOrder = a.library_id - b.library_id;
      if (libraryIdOrder !== 0) {
        return libraryIdOrder;
      }
    }
  }

  return compareContentPosition(a, b);
}

export function hasActiveContentSearch(filters: ContentSearchFilters): boolean {
  const normalizedSelectedTags = filters.selectedTags.map((tag) => normalizeTag(tag)).filter(Boolean);

  return (
    filters.query.trim().length > 0 ||
    normalizeSearchContentTypes(filters.contentTypes).length > 0 ||
    normalizedSelectedTags.length > 0
  );
}

export function collectAvailableTags(contents: Content[]): string[] {
  const unique = new Set<string>();

  for (const content of contents) {
    for (const tag of content.tags ?? []) {
      const normalized = normalizeTag(tag);
      if (normalized) {
        unique.add(normalized);
      }
    }
  }

  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

export function filterContentsForSearch(
  contents: Content[],
  filters: ContentSearchFilters,
  libraryNamesById: Map<number, string>,
  sortContext: ContentSearchSortContext = {},
): Content[] {
  const normalizedQuery = filters.query.trim().toLowerCase();
  const shouldMatchRapidId = filters.matchRapidId ?? true;
  const shouldMatchRapidAlias = filters.matchRapidAlias ?? true;
  const shouldMatchNote = filters.matchNote ?? true;
  const normalizedContentTypes = normalizeSearchContentTypes(filters.contentTypes);
  const normalizedSelectedTags = filters.selectedTags.map((tag) => normalizeTag(tag)).filter(Boolean);
  const shouldMatchLibraryName = filters.scope === "global";

  const scopedContents =
    filters.scope === "current" && filters.selectedLibraryId !== null ?
      contents.filter((content) => content.library_id === filters.selectedLibraryId)
    : contents;

  const filtered = scopedContents.filter((content) => {
    if (normalizedContentTypes.length > 0 && !normalizedContentTypes.includes(content.content_type)) {
      return false;
    }

    const contentTags =
      normalizedSelectedTags.length > 0 || normalizedQuery ?
        (content.tags ?? []).map((tag) => normalizeTag(tag)).filter(Boolean)
      : [];

    if (normalizedSelectedTags.length > 0) {
      const contentTagSet = new Set(contentTags);
      // ponytail: OR (union) — content matches if it has ANY selected tag; more tags expand results.
      const hasAnySelectedTag = normalizedSelectedTags.some((tag) => contentTagSet.has(tag));
      if (!hasAnySelectedTag) {
        return false;
      }
    }

    if (!normalizedQuery) {
      return true;
    }

    const querySources = [
      content.text_value ?? "",
      ...(shouldMatchNote ? [content.note_text ?? ""] : []),
      contentTags.join(" "),
    ];
    if (shouldMatchLibraryName) {
      querySources.push(libraryNamesById.get(content.library_id) ?? "");
    }
    if (shouldMatchRapidId) {
      querySources.push(String(getContentRapidId(content)));
    }
    if (shouldMatchRapidAlias && content.rapid_alias) {
      querySources.push(content.rapid_alias);
    }

    return querySources.some((value) => matchesTextOrPinyin(value, normalizedQuery));
  });

  const resolvedSortContext: ContentSearchSortContext = {
    ...sortContext,
    mode: sortContext.mode ?? getSearchResultsSortMode(filters.scope),
  };

  return filtered.sort((a, b) => sortContentsForSearchResults(a, b, resolvedSortContext));
}
