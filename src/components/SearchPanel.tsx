import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Search, Filter, X } from "./icons";
import { CONTENT_TYPE } from "../constants/contentType";
import { Tooltip } from "./Tooltip";
import { useI18n } from "../i18n";
import type { SearchContentType, SearchScope } from "../utils/contentSearch";
import { blurAllFocusableElements } from "../utils/domFocus";
import { useContentSearch } from "../hooks/useContentSearch";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useAppLibraryViewData } from "../store/libraryViewData";

const SEARCH_FOCUS_EVENT = "search:focus";

interface SearchPanelProps {
  /** Optional element rendered to the left of the search input */
  rightSlot?: React.ReactNode;
}

export const SearchPanel: React.FC<SearchPanelProps> = ({ rightSlot }) => {
  const contents = useContentDataStore((state) => state.contents);
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);
  const libraries = useLibraryStore((state) => state.libraries);
  const { currentContents } = useAppLibraryViewData();

  const {
    availableSearchTags: availableTags,
    handleClearSearchTags: onClearTags,
    handleToggleSearchTag: onToggleTag,
    searchContentTypes: contentTypes,
    searchMatchRapidId: matchRapidId,
    searchQuery: query,
    searchScope: scope,
    selectedSearchTags: selectedTags,
    setSearchContentTypes: onContentTypesChange,
    setSearchMatchRapidId: onMatchRapidIdChange,
    setSearchQuery: onQueryChange,
    setSearchScope: onScopeChange,
  } = useContentSearch({ contents, currentLibraryContents: currentContents, libraries, selectedLibraryId });
  const { t } = useI18n();
  const contentTypeOptions = useMemo<Array<{ value: SearchContentType; label: string }>>(
    () => [
      { value: CONTENT_TYPE.TEXT, label: t("search.text") },
      { value: CONTENT_TYPE.IMAGE, label: t("search.image") },
      { value: CONTENT_TYPE.VIDEO, label: t("search.video") },
      { value: CONTENT_TYPE.AUDIO, label: t("search.audio") },
    ],
    [t],
  );
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterControlsRef = useRef<HTMLDivElement | null>(null);
  const filterPanelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const focusSearchInput = useCallback(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);

  useEffect(() => {
    const handleSearchFocusEvent = (event: Event) => {
      event.preventDefault();
      focusSearchInput();
    };

    window.addEventListener(SEARCH_FOCUS_EVENT, handleSearchFocusEvent);
    return () => {
      window.removeEventListener(SEARCH_FOCUS_EVENT, handleSearchFocusEvent);
    };
  }, [focusSearchInput]);

  const hasActiveScopeFilter = scope !== "current";
  const hasActiveRapidIdFilter = !matchRapidId;
  const hasActiveContentTypeFilter = contentTypes.length > 0;
  const hasActiveFilters =
    hasActiveScopeFilter || hasActiveContentTypeFilter || selectedTags.length > 0 || hasActiveRapidIdFilter;
  const filterButtonCornerClass = hasActiveFilters ? "rounded-r-xl" : "rounded-xl";

  const selectedTagsSet = useMemo(() => new Set(selectedTags), [selectedTags]);

  useEffect(() => {
    if (!isFilterOpen) {
      return;
    }

    const handleMouseDown = (event: MouseEvent) => {
      if (!filterControlsRef.current?.contains(event.target as Node)) {
        setIsFilterOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsFilterOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("touchstart", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("touchstart", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isFilterOpen]);

  useEffect(() => {
    if (isFilterOpen || !filterPanelRef.current) {
      return;
    }
    blurAllFocusableElements(filterPanelRef.current);
  }, [isFilterOpen]);

  const handleResetFilters = () => {
    onScopeChange("current");
    onContentTypesChange([]);
    if (!matchRapidId) {
      onMatchRapidIdChange(true);
    }
    onClearTags();
  };

  const handleToggleContentType = (nextType: SearchContentType) => {
    const newSelection =
      contentTypes.includes(nextType) ? contentTypes.filter((t) => t !== nextType) : [...contentTypes, nextType];
    onContentTypesChange(newSelection);
  };

  return (
    <div className="relative px-4 pt-4">
      <div className="flex items-center gap-2 min-h-10">
        <div className="relative flex-1 min-w-0">
          <span
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground"
            aria-hidden="true"
          >
            <Search className="w-4 h-4" />
          </span>

          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                if (query) {
                  onQueryChange("");
                } else {
                  searchInputRef.current?.blur();
                }
              }
            }}
            placeholder={t("search.placeholder")}
            aria-label={t("search.ariaLabel")}
            data-search-input
            className="w-full h-10 rounded-xl bg-surface pl-[34px] pr-[40px] text-sm text-foreground placeholder:text-foreground-variant focus:outline-none focus:bg-surface-variant perfect-flat border border-border/20 transition-colors duration-200"
          />

          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
            <Tooltip content={t("search.clear")} placement="bottom">
              <button
                type="button"
                onClick={() => onQueryChange("")}
                aria-label={t("search.clear")}
                disabled={query.length === 0}
                className={`h-6 w-6 rounded-full bg-foreground-variant text-foreground flex items-center justify-center transition-colors duration-200 perfect-flat ${
                  query.length === 0 ? "cursor-not-allowed opacity-50" : "hover:bg-primary"
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div ref={filterControlsRef} className="relative flex shrink-0 items-center">
          {hasActiveFilters && (
            <Tooltip content={t("search.reset")} placement="bottom">
              <button
                type="button"
                onClick={handleResetFilters}
                className="h-10 min-w-[80px] px-3 rounded-l-xl text-sm font-semibold bg-surface text-foreground hover:bg-surface-variant transition-colors duration-200 whitespace-nowrap perfect-flat border border-border/20"
              >
                {t("search.reset")}
              </button>
            </Tooltip>
          )}

          <Tooltip content={t("search.filters")} placement="bottom">
            <button
              type="button"
              onClick={() => setIsFilterOpen((prev) => !prev)}
              aria-label={t("search.toggleFilters")}
              aria-expanded={isFilterOpen}
              className={`h-10 min-w-[80px] px-3 ${filterButtonCornerClass} text-sm font-semibold transition-colors duration-200 flex items-center justify-center gap-1.5 whitespace-nowrap perfect-flat border border-border/20 ${
                isFilterOpen || hasActiveFilters ? "bg-secondary text-background" : (
                  "bg-surface text-foreground hover:bg-surface-variant"
                )
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              {t("search.filtersShort")}
            </button>
          </Tooltip>

          {/* Filter panel: always render but control visibility via CSS to prevent remounting flicker */}
          <div
            ref={filterPanelRef}
            className={`absolute right-0 top-full z-20 mt-2 w-[320px] max-w-[calc(100vw-2rem)] rounded-xl border border-border/20 bg-surface-variant p-4 transition-opacity duration-200 ${
              isFilterOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
            }`}
            aria-hidden={!isFilterOpen}
          >
            <p className="text-xs font-semibold text-foreground uppercase tracking-wide">{t("search.scope")}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onScopeChange("global")}
                className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                  scope === "global" ? "bg-secondary text-background" : "bg-surface text-foreground hover:bg-primary"
                }`}
              >
                {t("search.global")}
              </button>
              <button
                type="button"
                onClick={() => onScopeChange("current")}
                className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                  scope === "current" ? "bg-secondary text-background" : "bg-surface text-foreground hover:bg-primary"
                }`}
              >
                {t("search.current")}
              </button>
            </div>

            <p className="mt-4 text-xs font-semibold text-foreground uppercase tracking-wide">
              {t("search.contentType")}
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => onContentTypesChange([])}
                className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                  contentTypes.length === 0 ?
                    "bg-secondary text-background"
                  : "bg-surface text-foreground hover:bg-primary"
                }`}
              >
                {t("search.all")}
              </button>
              {contentTypeOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => handleToggleContentType(option.value)}
                  className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                    contentTypes.includes(option.value) ? "bg-secondary text-background" : (
                      "bg-surface text-foreground hover:bg-primary"
                    )
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="mt-4 flex items-center justify-between rounded-lg bg-surface pl-3 pr-2 py-2 perfect-flat">
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide">
                {t("search.matchRapidId")}
              </p>
              <button
                type="button"
                role="switch"
                aria-checked={matchRapidId}
                aria-label={t("search.matchRapidId")}
                onClick={() => onMatchRapidIdChange(!matchRapidId)}
                className={`h-7 min-w-[64px] rounded-md px-2 text-xs font-semibold transition-colors duration-200 perfect-flat ${
                  matchRapidId ? "bg-secondary text-background" : "bg-surface-variant text-foreground hover:bg-primary"
                }`}
              >
                {matchRapidId ? t("common.on") : t("common.off")}
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between">
              <p className="text-xs font-semibold text-foreground uppercase tracking-wide">{t("search.tags")}</p>
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  onClick={onClearTags}
                  className="text-xs text-foreground-variant hover:text-foreground transition-colors duration-200 perfect-flat"
                >
                  {t("search.clearTags")}
                </button>
              )}
            </div>

            {availableTags.length > 0 ?
              <div className="mt-2 max-h-32 overflow-y-auto scrollbar-hide pr-1">
                <div className="flex flex-wrap gap-2">
                  {availableTags.map((tag) => {
                    const isSelected = selectedTagsSet.has(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => onToggleTag(tag)}
                        className={`px-2 py-1 rounded-lg text-xs transition-colors duration-200 perfect-flat ${
                          isSelected ? "bg-secondary text-background" : "bg-surface text-foreground hover:bg-primary"
                        }`}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            : <p className="mt-2 text-xs text-foreground-variant">{t("search.noTags")}</p>}
          </div>
        </div>
        {rightSlot}
      </div>
    </div>
  );
};
