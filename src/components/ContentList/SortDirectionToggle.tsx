/**
 * SortDirectionToggle component
 *
 * Ascending/descending toggle button, placed to the right of SortModeSelector.
 * Only available in non-Manual sort modes.
 */
import React, { useCallback } from "react";
import { useI18n } from "../../i18n";
import type { SortDirection } from "../../utils/contentReorder";
import { Tooltip } from "../Tooltip";
import { SORT_MODE_SELECTOR_HEIGHT } from "./constants";

interface SortDirectionToggleProps {
  direction: SortDirection;
  onChange: (direction: SortDirection) => void;
  disabled?: boolean;
}

export const SortDirectionToggle: React.FC<SortDirectionToggleProps> = ({ direction, onChange, disabled = false }) => {
  const { t } = useI18n();

  const handleToggle = useCallback(() => {
    if (disabled) return;
    onChange(direction === "asc" ? "desc" : "asc");
  }, [direction, disabled, onChange]);

  const label = direction === "asc" ? t("contentList.sortAsc") : t("contentList.sortDesc");

  return (
    <Tooltip content={label} placement="bottom" wrapperStyle={{ height: SORT_MODE_SELECTOR_HEIGHT }}>
      <button
        type="button"
        className={[
          "flex items-center justify-center shrink-0",
          "w-10 h-full",
          "text-foreground",
          "bg-surface hover:bg-surface-variant",
          "border-y border-r border-border/20 rounded-r-xl transition-colors duration-200",
          disabled ? "opacity-40 cursor-not-allowed" : "opacity-100 cursor-pointer",
        ].join(" ")}
        style={{ height: SORT_MODE_SELECTOR_HEIGHT }}
        onClick={handleToggle}
        disabled={disabled}
        aria-label={label}
        data-testid="sort-direction-toggle"
      >
        {direction === "asc" ?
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
  );
};
