import { useCallback, useEffect, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { Content, Library } from "../types";
import {
  collectAvailableTags,
  filterContentsForSearch,
  getSearchResultsSortMode,
  hasActiveContentSearch,
  type SearchContentType,
  type SearchResultsSortMode,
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
  searchMatchRapidId: boolean;
  searchMatchRapidAlias: boolean;
  searchMatchNote: boolean;
  searchQuery: string;
  searchResults: Content[];
  searchResultsSortMode: SearchResultsSortMode;
  searchScope: SearchScope;
  selectedSearchTags: string[];
  setSearchContentTypes: Dispatch<SetStateAction<SearchContentType[]>>;
  setSearchMatchRapidId: Dispatch<SetStateAction<boolean>>;
  setSearchMatchRapidAlias: Dispatch<SetStateAction<boolean>>;
  setSearchMatchNote: Dispatch<SetStateAction<boolean>>;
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
  const [searchScope, setSearchScope] = useState<SearchScope>("current");
  const [searchContentTypes, setSearchContentTypes] = useState<SearchContentType[]>([]);
  const [searchMatchRapidId, setSearchMatchRapidId] = useState(true);
  const [searchMatchRapidAlias, setSearchMatchRapidAlias] = useState(true);
  const [searchMatchNote, setSearchMatchNote] = useState(true);
  const [selectedSearchTags, setSelectedSearchTags] = useState<string[]>([]);
  const searchResultsSortMode = getSearchResultsSortMode(searchScope);

  const libraryNamesById = useMemo(() => {
    const map = new Map<number, string>();
    for (const library of libraries) {
      map.set(library.id, library.name);
    }
    return map;
  }, [libraries]);

  const libraryOrderById = useMemo(() => {
    const map = new Map<number, number>();
    for (const library of libraries) {
      map.set(library.id, library.position);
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
    setSelectedSearchTags((previousTags) => previousTags.filter((tag) => availableSearchTags.includes(tag)));
  }, [availableSearchTags]);

  const isSearchActive = useMemo(() => {
    return hasActiveContentSearch({
      query: searchQuery,
      scope: searchScope,
      contentTypes: searchContentTypes,
      matchRapidId: searchMatchRapidId,
      matchRapidAlias: searchMatchRapidAlias,
      matchNote: searchMatchNote,
      selectedTags: selectedSearchTags,
      selectedLibraryId,
    });
  }, [
    searchContentTypes,
    searchMatchRapidAlias,
    searchMatchRapidId,
    searchMatchNote,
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
        matchRapidId: searchMatchRapidId,
        matchRapidAlias: searchMatchRapidAlias,
        matchNote: searchMatchNote,
        selectedTags: selectedSearchTags,
        selectedLibraryId,
      },
      libraryNamesById,
      { mode: searchResultsSortMode, ...(searchScope === "global" ? { libraryOrderById } : {}) },
    );
  }, [
    isSearchActive,
    libraryOrderById,
    libraryNamesById,
    scopeContents,
    searchContentTypes,
    searchMatchRapidAlias,
    searchMatchRapidId,
    searchMatchNote,
    searchQuery,
    searchResultsSortMode,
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
    searchMatchRapidAlias,
    searchMatchRapidId,
    searchMatchNote,
    searchQuery,
    searchResults,
    searchResultsSortMode,
    searchScope,
    selectedSearchTags,
    setSearchContentTypes,
    setSearchMatchRapidId,
    setSearchMatchRapidAlias,
    setSearchMatchNote,
    setSearchQuery,
    setSearchScope,
  };
}
