import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Filter, X, Check } from "./Icon";
import { CONTENT_TYPE } from "../constants/contentType";
import { Tooltip } from "./Tooltip";
import { useI18n } from "../i18n";
import type { SearchContentType, SearchScope } from "../utils/contentSearch";
import type { SortMode, SortDirection } from "../utils/contentReorder";
import { blurAllFocusableElements } from "../utils/domFocus";

const SEARCH_FOCUS_EVENT = "search:focus";

// ── Sort mode options ─────────────────────────────────────────────────────────

interface SortModeOption {
  mode: SortMode;
  labelKey: string;
}

const SORT_OPTIONS: SortModeOption[] = [
  { mode: "manual", labelKey: "contentList.sortManual" },
  { mode: "content-type", labelKey: "contentList.sortByType" },
  { mode: "rapid-id", labelKey: "contentList.sortByRapidId" },
  { mode: "content", labelKey: "contentList.sortByContent" },
];

// ── Component ─────────────────────────────────────────────────────────────────

export interface SearchBarProps {
  availableTags: string[];
  contentTypes: SearchContentType[];
  matchRapidId: boolean;
  matchRapidAlias: boolean;
  onClearTags: () => void;
  onContentTypesChange: (types: SearchContentType[]) => void;
  onMatchRapidIdChange: (value: boolean) => void;
  onMatchRapidAliasChange: (value: boolean) => void;
  onQueryChange: (value: string) => void;
  onScopeChange: (scope: SearchScope) => void;
  onToggleTag: (tag: string) => void;
  query: string;
  scope: SearchScope;
  selectedTags: string[];
  sortMode: SortMode;
  sortDirection: SortDirection;
  onSortModeChange: (mode: SortMode) => void;
  onSortDirectionChange: (direction: SortDirection) => void;
  /** True when there are no contents — sort controls are disabled */
  sortDisabled: boolean;
}

export const SearchBar: React.FC<SearchBarProps> = ({
  availableTags,
  contentTypes,
  matchRapidId,
  matchRapidAlias,
  onClearTags,
  onContentTypesChange,
  onMatchRapidIdChange,
  onMatchRapidAliasChange,
  onQueryChange,
  onScopeChange,
  onToggleTag,
  query,
  scope,
  selectedTags,
  sortMode,
  sortDirection,
  onSortModeChange,
  onSortDirectionChange,
  sortDisabled,
}) => {
  const { t } = useI18n();
  const contentTypeOptions = useMemo<Array<{ value: SearchContentType; label: string }>>(
    () => [
      { value: CONTENT_TYPE.TEXT, label: t("search.text") },
      { value: CONTENT_TYPE.URL, label: t("search.url") },
      { value: CONTENT_TYPE.FILE, label: t("search.file") },
    ],
    [t],
  );
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterControlsRef = useRef<HTMLDivElement | null>(null);
  const filterPanelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // ── Sort mode dropdown state ────────────────────────────────────────────────

  const [isSortOpen, setIsSortOpen] = useState(false);
  const sortContainerRef = useRef<HTMLDivElement>(null);
  const sortOptionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const currentSortOption = SORT_OPTIONS.find((opt) => opt.mode === sortMode) ?? SORT_OPTIONS[0];
  const isSortDirectionDisabled = sortDisabled || sortMode === "manual";

  // ── Search input focus ──────────────────────────────────────────────────────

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

  // ── Filter panel ────────────────────────────────────────────────────────────

  const hasActiveFilters =
    scope !== "current" || contentTypes.length > 0 || selectedTags.length > 0 || !matchRapidId || !matchRapidAlias;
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
    if (!matchRapidAlias) {
      onMatchRapidAliasChange(true);
    }
    onClearTags();
  };

  const handleToggleContentType = (nextType: SearchContentType) => {
    const newSelection =
      contentTypes.includes(nextType) ? contentTypes.filter((t) => t !== nextType) : [...contentTypes, nextType];
    onContentTypesChange(newSelection);
  };

  // ── Sort mode dropdown handlers ─────────────────────────────────────────────

  useEffect(() => {
    if (isSortOpen) {
      const activeButton = sortOptionRefs.current.get(sortMode);
      activeButton?.focus();
    }
  }, [isSortOpen, sortMode]);

  const handleSortToggle = useCallback(() => {
    if (sortDisabled) return;
    setIsSortOpen((prev) => !prev);
  }, [sortDisabled]);

  const handleSortSelect = useCallback(
    (mode: SortMode) => {
      onSortModeChange(mode);
      setIsSortOpen(false);
      sortContainerRef.current?.querySelector<HTMLButtonElement>('[data-testid="sort-mode-toggle"]')?.focus();
    },
    [onSortModeChange],
  );

  const handleSortBlur = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    if (!sortContainerRef.current?.contains(e.relatedTarget as Node)) {
      setIsSortOpen(false);
    }
  }, []);

  const handleSortContainerKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape" && isSortOpen) {
        e.stopPropagation();
        setIsSortOpen(false);
        sortContainerRef.current?.querySelector<HTMLButtonElement>('[data-testid="sort-mode-toggle"]')?.focus();
      }
    },
    [isSortOpen],
  );

  const handleSortOptionKeyDown = useCallback((e: React.KeyboardEvent, modeIndex: number) => {
    let nextIndex: number | null = null;

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        nextIndex = (modeIndex + 1) % SORT_OPTIONS.length;
        break;
      case "ArrowUp":
        e.preventDefault();
        nextIndex = (modeIndex - 1 + SORT_OPTIONS.length) % SORT_OPTIONS.length;
        break;
      case "Home":
        e.preventDefault();
        nextIndex = 0;
        break;
      case "End":
        e.preventDefault();
        nextIndex = SORT_OPTIONS.length - 1;
        break;
    }

    if (nextIndex !== null) {
      const nextMode = SORT_OPTIONS[nextIndex].mode;
      sortOptionRefs.current.get(nextMode)?.focus();
    }
  }, []);

  const setSortOptionRef = useCallback((mode: string, el: HTMLButtonElement | null) => {
    if (el) {
      sortOptionRefs.current.set(mode, el);
    } else {
      sortOptionRefs.current.delete(mode);
    }
  }, []);

  // ── Sort direction toggle handler ───────────────────────────────────────────

  const handleSortDirectionToggle = useCallback(() => {
    if (isSortDirectionDisabled) return;
    onSortDirectionChange(sortDirection === "asc" ? "desc" : "asc");
  }, [sortDirection, isSortDirectionDisabled, onSortDirectionChange]);

  const sortDirectionLabel = sortDirection === "asc" ? t("contentList.sortAsc") : t("contentList.sortDesc");

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="relative px-4 pt-4">
      <div className="flex items-center gap-2 min-h-10">
        <div className="relative flex-1 min-w-0 gap-1.5">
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
            className="w-full h-10 rounded-xl bg-surface pl-[34px] pr-[40px] text-sm text-foreground placeholder:text-foreground-variant focus:bg-surface-variant perfect-flat border border-border/20 focus:border-surface-variant transition-colors duration-200"
          />

          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
            <Tooltip content={t("search.clear")} placement="bottom">
              <button
                type="button"
                onClick={() => onQueryChange("")}
                aria-label={t("search.clear")}
                disabled={query.length === 0}
                className={`h-6 w-6 rounded-full bg-foreground text-background flex items-center justify-center transition-colors duration-200 perfect-flat ${
                  query.length === 0 ? "cursor-not-allowed opacity-40" : "hover:bg-primary"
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

          <div
            ref={filterPanelRef}
            className={`absolute right-0 top-full z-20 mt-2 w-[320px] max-w-[calc(100vw-2rem)] rounded-xl bg-surface-variant/80 backdrop-blur-[2px] p-4 transition-opacity duration-200 ${
              isFilterOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
            }`}
            aria-hidden={!isFilterOpen}
          >
            <p className="text-xs font-semibold text-foreground uppercase">{t("search.scope")}</p>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onScopeChange("global")}
                className={`h-8 rounded-lg text-xs transition-colors duration-200 perfect-flat ${
                  scope === "global" ? "bg-secondary text-background" : "bg-surface text-foreground hover:bg-primary"
                }`}
              >
                {t("search.global")}
              </button>
              <button
                type="button"
                onClick={() => onScopeChange("current")}
                className={`h-8 rounded-lg text-xs transition-colors duration-200 perfect-flat ${
                  scope === "current" ? "bg-secondary text-background" : "bg-surface text-foreground hover:bg-primary"
                }`}
              >
                {t("search.current")}
              </button>
            </div>

            <p className="mt-4 text-xs font-semibold text-foreground uppercase">{t("search.contentType")}</p>
            <div className="mt-2 grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => onContentTypesChange([])}
                className={`h-8 rounded-lg text-xs transition-colors duration-200 perfect-flat ${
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
                  className={`h-8 rounded-lg text-xs transition-colors duration-200 perfect-flat ${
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
              <p className="text-xs font-semibold text-foreground uppercase">{t("search.matchRapidId")}</p>
              <button
                type="button"
                role="switch"
                aria-checked={matchRapidId}
                aria-label={t("search.matchRapidId")}
                onClick={() => onMatchRapidIdChange(!matchRapidId)}
                className={`h-7 min-w-[64px] rounded-sm px-2 text-xs font-semibold transition-colors duration-200 perfect-flat ${
                  matchRapidId ? "bg-secondary text-background" : "bg-surface-variant text-foreground hover:bg-primary"
                }`}
              >
                {matchRapidId ? t("common.on") : t("common.off")}
              </button>
            </div>

            <div className="mt-2 flex items-center justify-between rounded-lg bg-surface pl-3 pr-2 py-2 perfect-flat">
              <p className="text-xs font-semibold text-foreground uppercase">{t("search.matchRapidAlias")}</p>
              <button
                type="button"
                role="switch"
                aria-checked={matchRapidAlias}
                aria-label={t("search.matchRapidAlias")}
                onClick={() => onMatchRapidAliasChange(!matchRapidAlias)}
                className={`h-7 min-w-[64px] rounded-sm px-2 text-xs font-semibold transition-colors duration-200 perfect-flat ${
                  matchRapidAlias ? "bg-secondary text-background" : (
                    "bg-surface-variant text-foreground hover:bg-primary"
                  )
                }`}
              >
                {matchRapidAlias ? t("common.on") : t("common.off")}
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between">
              <p className="text-xs font-semibold text-foreground uppercase">{t("search.tags")}</p>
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
              <div className="mt-2 max-h-32 overflow-y-auto scrollbar-hide">
                <div className="flex flex-wrap gap-1.5">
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
            : <p className="mt-1 text-xs text-foreground-variant">{t("search.noTags")}</p>}
          </div>
        </div>

        {/* Sort mode selector + direction toggle */}
        <div className="flex items-center">
          {/* Sort mode dropdown */}
          <div
            ref={sortContainerRef}
            className="relative shrink-0 h-10"
            onBlur={handleSortBlur}
            onKeyDown={handleSortContainerKeyDown}
            data-testid="sort-mode-selector"
          >
            <Tooltip content={t("contentList.sortMode")} placement="bottom" wrapperClassName="h-full">
              <button
                type="button"
                className={[
                  "flex items-center gap-1.5 h-full px-3 text-sm font-semibold whitespace-nowrap border border-border/20 rounded-l-xl transition-colors duration-200",
                  isSortOpen ? "bg-secondary text-background" : "bg-surface text-foreground hover:bg-surface-variant",
                  sortDisabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer",
                ].join(" ")}
                onClick={handleSortToggle}
                onMouseDown={(e) => e.preventDefault()}
                disabled={sortDisabled}
                aria-label={t("contentList.sortMode")}
                aria-expanded={isSortOpen}
                aria-haspopup="listbox"
                data-testid="sort-mode-toggle"
              >
                <svg
                  className="w-3.5 h-3.5 shrink-0"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2 4h12M4 8h8M6 12h4" />
                </svg>
                <span className="truncate">{t(currentSortOption.labelKey)}</span>
                <svg
                  className={[
                    "w-3 h-3 ml-auto shrink-0 transition-transform duration-200",
                    isSortOpen ? "rotate-180" : "",
                  ].join(" ")}
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>
            </Tooltip>

            {isSortOpen && (
              <div
                role="listbox"
                aria-label={t("contentList.sortMode")}
                className="absolute right-0 top-full mt-2 z-30 min-w-[140px] rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat overflow-hidden"
                data-testid="sort-mode-dropdown"
              >
                {SORT_OPTIONS.map((option, index) => {
                  const isActive = option.mode === sortMode;
                  return (
                    <button
                      key={option.mode}
                      ref={(el) => setSortOptionRef(option.mode, el)}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      tabIndex={-1}
                      className={[
                        "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat",
                        "flex items-center justify-between gap-3",
                        isActive ? "bg-secondary font-bold" : "text-foreground/70 hover:bg-primary",
                      ].join(" ")}
                      onClick={() => handleSortSelect(option.mode)}
                      onKeyDown={(e) => handleSortOptionKeyDown(e, index)}
                      data-testid={`sort-mode-option-${option.mode}`}
                    >
                      <span>{t(option.labelKey)}</span>
                      {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sort direction toggle */}
          <Tooltip content={sortDirectionLabel} placement="bottom" wrapperClassName="h-10">
            <button
              type="button"
              className={[
                "flex items-center justify-center shrink-0",
                "w-10 h-10",
                "text-foreground",
                "bg-surface hover:bg-surface-variant",
                "border-y border-r border-border/20 rounded-r-xl transition-colors duration-200",
                isSortDirectionDisabled ? "opacity-40 cursor-not-allowed" : "opacity-100 cursor-pointer",
              ].join(" ")}
              onClick={handleSortDirectionToggle}
              disabled={isSortDirectionDisabled}
              aria-label={sortDirectionLabel}
              data-testid="sort-direction-toggle"
            >
              {sortDirection === "asc" ?
                <svg
                  className="w-4 h-4"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3v10" />
                  <path d="M4 7l4-4 4 4" />
                </svg>
              : <svg
                  className="w-4 h-4"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3v10" />
                  <path d="M4 9l4 4 4-4" />
                </svg>
              }
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
};
