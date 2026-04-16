import { useCallback, useEffect, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { Content, Library } from "../types";
import {
  collectAvailableTags,
  filterContentsForSearch,
  hasActiveContentSearch,
  type SearchContentType,
  type SearchScope,
} from "../utils/contentSearch";

interface UseContentSearchOptions {
  contents: Content[];
  currentLibraryContents: Content[];
  libraries: Library[];
  selectedLibraryId: number | null;
}

interface UseContentSearchResult {
  availableSearchTags: string[];
  handleClearSearchTags: () => void;
  handleToggleSearchTag: (tag: string) => void;
  isSearchActive: boolean;
  searchContentTypes: SearchContentType[];
  searchMatchDisplayId: boolean;
  searchQuery: string;
  searchResults: Content[];
  searchScope: SearchScope;
  selectedSearchTags: string[];
  setSearchContentTypes: Dispatch<SetStateAction<SearchContentType[]>>;
  setSearchMatchDisplayId: Dispatch<SetStateAction<boolean>>;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  setSearchScope: Dispatch<SetStateAction<SearchScope>>;
}

export function useContentSearch({
  contents,
  currentLibraryContents,
  libraries,
  selectedLibraryId,
}: UseContentSearchOptions): UseContentSearchResult {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<SearchScope>("global");
  const [searchContentTypes, setSearchContentTypes] = useState<SearchContentType[]>([]);
  const [searchMatchDisplayId, setSearchMatchDisplayId] = useState(true);
  const [selectedSearchTags, setSelectedSearchTags] = useState<string[]>([]);

  const libraryNamesById = useMemo(() => {
    const map = new Map<number, string>();
    for (const library of libraries) {
      map.set(library.id, library.name);
    }
    return map;
  }, [libraries]);

  const scopeContents = useMemo(() => {
    if (searchScope === "current" && selectedLibraryId !== null) {
      return currentLibraryContents;
    }

    return contents;
  }, [contents, currentLibraryContents, searchScope, selectedLibraryId]);

  const availableSearchTags = useMemo(() => {
    return collectAvailableTags(scopeContents);
  }, [scopeContents]);

  useEffect(() => {
    setSelectedSearchTags((previousTags) =>
      previousTags.filter((tag) => availableSearchTags.includes(tag))
    );
  }, [availableSearchTags]);

  const isSearchActive = useMemo(() => {
    return hasActiveContentSearch({
      query: searchQuery,
      scope: searchScope,
      contentTypes: searchContentTypes,
      matchDisplayId: searchMatchDisplayId,
      selectedTags: selectedSearchTags,
      selectedLibraryId,
    });
  }, [
    searchContentTypes,
    searchMatchDisplayId,
    searchQuery,
    searchScope,
    selectedLibraryId,
    selectedSearchTags,
  ]);

  const searchResults = useMemo(() => {
    if (!isSearchActive) {
      return [];
    }

    return filterContentsForSearch(
      scopeContents,
      {
        query: searchQuery,
        scope: searchScope,
        contentTypes: searchContentTypes,
        matchDisplayId: searchMatchDisplayId,
        selectedTags: selectedSearchTags,
        selectedLibraryId,
      },
      libraryNamesById
    );
  }, [
    isSearchActive,
    libraryNamesById,
    scopeContents,
    searchContentTypes,
    searchMatchDisplayId,
    searchQuery,
    searchScope,
    selectedLibraryId,
    selectedSearchTags,
  ]);

  const handleToggleSearchTag = useCallback((tag: string) => {
    setSelectedSearchTags((previousTags) => {
      if (previousTags.includes(tag)) {
        return previousTags.filter((existingTag) => existingTag !== tag);
      }

      return [...previousTags, tag];
    });
  }, []);

  const handleClearSearchTags = useCallback(() => {
    setSelectedSearchTags([]);
  }, []);

  return {
    availableSearchTags,
    handleClearSearchTags,
    handleToggleSearchTag,
    isSearchActive,
    searchContentTypes,
    searchMatchDisplayId,
    searchQuery,
    searchResults,
    searchScope,
    selectedSearchTags,
    setSearchContentTypes,
    setSearchMatchDisplayId,
    setSearchQuery,
    setSearchScope,
  };
}
