import React, { useEffect, useRef, useState } from "react";
import { Settings, X } from "./icons";
import { Tooltip } from "./Tooltip";
import type { SearchContentType, SearchScope } from "../utils/contentSearch";

interface SearchPanelProps {
  query: string;
  onQueryChange: (value: string) => void;
  scope: SearchScope;
  onScopeChange: (scope: SearchScope) => void;
  contentTypes: SearchContentType[];
  onContentTypesChange: (contentTypes: SearchContentType[]) => void;
  matchDisplayId: boolean;
  onMatchDisplayIdChange: (enabled: boolean) => void;
  availableTags: string[];
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
  onClearTags: () => void;
  isSearchActive: boolean;
  resultCount: number;
}

const CONTENT_TYPE_OPTIONS: Array<{ value: SearchContentType; label: string }> = [
  { value: "text", label: "Text" },
  { value: "image", label: "Image" },
  { value: "video", label: "Video" },
  { value: "audio", label: "Audio" },
];

export const SearchPanel: React.FC<SearchPanelProps> = ({
  query,
  onQueryChange,
  scope,
  onScopeChange,
  contentTypes = [],
  onContentTypesChange,
  matchDisplayId,
  onMatchDisplayIdChange,
  availableTags,
  selectedTags,
  onToggleTag,
  onClearTags,
  isSearchActive,
  resultCount,
}) => {
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const hasActiveScopeFilter = scope !== "global";
  const hasActiveDisplayIdFilter = !matchDisplayId;
  const hasActiveContentTypeFilter = contentTypes.length > 0;
  const hasActiveFilters =
    hasActiveScopeFilter ||
    hasActiveContentTypeFilter ||
    selectedTags.length > 0 ||
    hasActiveDisplayIdFilter;

  useEffect(() => {
    if (!isFilterOpen) {
      return;
    }

    const handleMouseDown = (event: MouseEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) {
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

  const handleResetFilters = () => {
    onScopeChange("global");
    onContentTypesChange([]);
    if (!matchDisplayId) {
      onMatchDisplayIdChange(true);
    }
    onClearTags();
  };

  const handleToggleContentType = (nextType: SearchContentType) => {
    const currentSelection = new Set(contentTypes);
    if (currentSelection.has(nextType)) {
      currentSelection.delete(nextType);
    } else {
      currentSelection.add(nextType);
    }

    const nextSelection = CONTENT_TYPE_OPTIONS.map((option) => option.value).filter((value) =>
      currentSelection.has(value)
    );

    onContentTypesChange(nextSelection);
  };

  return (
    <div ref={panelRef} className="relative px-4 pt-4">
      <div className="flex items-center gap-2 min-h-10">
        <div className="relative flex-1 min-w-0">
          <span
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-variant"
            aria-hidden="true"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-4 h-4"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
          </span>

          <input
            type="text"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search contents..."
            aria-label="Search contents"
            className="w-full h-10 rounded-lg bg-surface pl-[34px] pr-[40px] text-sm text-foreground placeholder:text-foreground-variant focus:outline-none perfect-flat"
          />

          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => onQueryChange("")}
              aria-label="Clear search"
              disabled={query.length === 0}
              className={`h-6 w-6 rounded-full bg-surface-variant text-foreground flex items-center justify-center transition-colors duration-200 perfect-flat ${
                query.length === 0 ? "cursor-not-allowed opacity-50" : "hover:bg-primary"
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <Tooltip content="Search Filters" placement="bottom">
          <button
            type="button"
            onClick={() => setIsFilterOpen((prev) => !prev)}
            aria-label="Toggle filters"
            aria-expanded={isFilterOpen}
            className={`h-10 px-3 rounded-lg text-xs font-semibold transition-colors duration-200 flex items-center gap-1.5 perfect-flat ${
              isFilterOpen || hasActiveFilters
                ? "bg-secondary text-background"
                : "bg-surface text-foreground hover:bg-surface-variant"
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Filters
          </button>
        </Tooltip>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="h-10 px-3 rounded-lg text-xs font-semibold bg-surface text-foreground hover:bg-surface-variant transition-colors duration-200 whitespace-nowrap perfect-flat"
          >
            Reset
          </button>
        )}
      </div>

      {/* Filter panel: always render but control visibility via CSS to prevent remounting flicker */}
      <div
        className={`absolute right-4 top-full z-20 mt-2 w-[320px] max-w-[calc(100vw-2rem)] rounded-xl border border-border/20 bg-surface-variant p-4 ${
          isFilterOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        style={{ visibility: isFilterOpen ? "visible" : "hidden" }}
        aria-hidden={!isFilterOpen}
      >
        <div className={isFilterOpen ? "block" : "hidden"}>
          <p className="text-xs font-semibold text-foreground uppercase tracking-wide">
            Search scope
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onScopeChange("global")}
              className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                scope === "global"
                  ? "bg-secondary text-background"
                  : "bg-surface text-foreground hover:bg-primary"
              }`}
            >
              Global
            </button>
            <button
              type="button"
              onClick={() => onScopeChange("current")}
              className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                scope === "current"
                  ? "bg-secondary text-background"
                  : "bg-surface text-foreground hover:bg-primary"
              }`}
            >
              Current
            </button>
          </div>

          <p className="mt-4 text-xs font-semibold text-foreground uppercase tracking-wide">
            Content type
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onContentTypesChange([])}
              className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                contentTypes.length === 0
                  ? "bg-secondary text-background"
                  : "bg-surface text-foreground hover:bg-primary"
              }`}
            >
              All
            </button>
            {CONTENT_TYPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => handleToggleContentType(option.value)}
                className={`h-8 rounded-lg text-xs font-medium transition-colors duration-200 perfect-flat ${
                  contentTypes.includes(option.value)
                    ? "bg-secondary text-background"
                    : "bg-surface text-foreground hover:bg-primary"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="mt-4 flex items-center justify-between rounded-lg bg-surface pl-3 pr-2 py-2 perfect-flat">
            <p className="text-xs font-semibold text-foreground uppercase tracking-wide">
              Match Display ID
            </p>
            <button
              type="button"
              role="switch"
              aria-checked={matchDisplayId}
              aria-label="Match Display ID"
              onClick={() => onMatchDisplayIdChange(!matchDisplayId)}
              className={`h-7 min-w-[64px] rounded-md px-2 text-xs font-semibold transition-colors duration-200 perfect-flat ${
                matchDisplayId
                  ? "bg-secondary text-background hover:bg-secondary"
                  : "bg-surface-variant text-foreground hover:bg-primary"
              }`}
            >
              {matchDisplayId ? "On" : "Off"}
            </button>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <p className="text-xs font-semibold text-foreground uppercase tracking-wide">Tags</p>
            {selectedTags.length > 0 && (
              <button
                type="button"
                onClick={onClearTags}
                className="text-xs text-foreground-variant hover:text-foreground transition-colors duration-200 perfect-flat"
              >
                Clear tags
              </button>
            )}
          </div>

          {availableTags.length > 0 ? (
            <div className="mt-2 max-h-32 overflow-y-auto scrollbar-hide pr-1">
              <div className="flex flex-wrap gap-2">
                {availableTags.map((tag) => {
                  const isSelected = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onToggleTag(tag)}
                      className={`px-2 py-1 rounded-full text-xs transition-colors duration-200 perfect-flat ${
                        isSelected
                          ? "bg-secondary text-background"
                          : "bg-surface text-foreground hover:bg-primary"
                      }`}
                    >
                      #{tag}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-foreground-variant">No tags available.</p>
          )}
        </div>
      </div>
    </div>
  );
};
