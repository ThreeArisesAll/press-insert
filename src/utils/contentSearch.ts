import type { Content } from "../types";
import { getContentDisplayId } from "./contentDisplayId";
import { normalizeTag } from "./tags";

export type SearchScope = "global" | "current";
export type SearchContentType = Content["content_type"];
const SEARCH_CONTENT_TYPE_VALUES: SearchContentType[] = ["text", "image", "video", "audio"];

function normalizeSearchContentTypes(
  contentTypes: SearchContentType[] | null | undefined
): SearchContentType[] {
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
  matchDisplayId?: boolean;
}

export function hasActiveContentSearch(filters: ContentSearchFilters): boolean {
  const normalizedSelectedTags = filters.selectedTags
    .map((tag) => normalizeTag(tag))
    .filter(Boolean);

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
  libraryNamesById: Map<number, string>
): Content[] {
  const normalizedQuery = filters.query.trim().toLowerCase();
  const shouldMatchDisplayId = filters.matchDisplayId ?? true;
  const normalizedContentTypes = normalizeSearchContentTypes(filters.contentTypes);
  const normalizedSelectedTags = filters.selectedTags
    .map((tag) => normalizeTag(tag))
    .filter(Boolean);
  const shouldMatchLibraryName = filters.scope === "global";

  const scopedContents =
    filters.scope === "current" && filters.selectedLibraryId !== null
      ? contents.filter((content) => content.library_id === filters.selectedLibraryId)
      : contents;

  const filtered = scopedContents.filter((content) => {
    if (
      normalizedContentTypes.length > 0 &&
      !normalizedContentTypes.includes(content.content_type)
    ) {
      return false;
    }

    const contentTags =
      normalizedSelectedTags.length > 0 || normalizedQuery
        ? (content.tags ?? []).map((tag) => normalizeTag(tag)).filter(Boolean)
        : [];

    if (normalizedSelectedTags.length > 0) {
      const contentTagSet = new Set(contentTags);
      const hasAllSelectedTags = normalizedSelectedTags.every((tag) => contentTagSet.has(tag));
      if (!hasAllSelectedTags) {
        return false;
      }
    }

    if (!normalizedQuery) {
      return true;
    }

    const querySources = [
      content.text_value ?? "",
      content.note_text ?? "",
      content.image_path ?? "",
      content.video_path ?? "",
      content.audio_path ?? "",
      contentTags.join(" "),
    ];
    if (shouldMatchLibraryName) {
      querySources.push(libraryNamesById.get(content.library_id) ?? "");
    }
    if (shouldMatchDisplayId) {
      querySources.push(String(getContentDisplayId(content)));
    }

    return querySources.some((value) => value.toLowerCase().includes(normalizedQuery));
  });

  return filtered.sort((a, b) => b.updated_at - a.updated_at || b.id - a.id);
}
