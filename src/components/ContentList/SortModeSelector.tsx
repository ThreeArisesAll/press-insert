/**
 * SortModeSelector component
 *
 * Content list sort mode dropdown selector.
 * Provides four sort modes: manual, by type, by Rapid ID, by content.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import type { SortMode } from "../../utils/contentReorder";
import { Check } from "../Icon";
import { Tooltip } from "../Tooltip";
import { SORT_MODE_SELECTOR_HEIGHT } from "./constants";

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

interface SortModeSelectorProps {
  sortMode: SortMode;
  onChange: (mode: SortMode) => void;
  /** True when there are no contents — selector may be hidden or disabled */
  disabled?: boolean;
}

export const SortModeSelector: React.FC<SortModeSelectorProps> = ({ sortMode, onChange, disabled = false }) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const currentOption = SORT_OPTIONS.find((opt) => opt.mode === sortMode) ?? SORT_OPTIONS[0];

  // When dropdown opens, focus the currently active option
  useEffect(() => {
    if (open) {
      const activeButton = optionRefs.current.get(sortMode);
      activeButton?.focus();
    }
  }, [open, sortMode]);

  const handleToggle = useCallback(() => {
    if (disabled) return;
    setOpen((prev) => !prev);
  }, [disabled]);

  const handleSelect = useCallback(
    (mode: SortMode) => {
      onChange(mode);
      setOpen(false);
      containerRef.current?.querySelector<HTMLButtonElement>('[data-testid="sort-mode-toggle"]')?.focus();
    },
    [onChange],
  );

  const handleBlur = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    if (!containerRef.current?.contains(e.relatedTarget as Node)) {
      setOpen(false);
    }
  }, []);

  // Escape closes the dropdown
  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        e.stopPropagation();
        setOpen(false);
        containerRef.current?.querySelector<HTMLButtonElement>('[data-testid="sort-mode-toggle"]')?.focus();
      }
    },
    [open],
  );

  // Arrow keys, Home & End navigate between options; Enter/Space selects
  const handleOptionKeyDown = useCallback((e: React.KeyboardEvent, modeIndex: number) => {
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
      optionRefs.current.get(nextMode)?.focus();
    }
  }, []);

  const setOptionRef = useCallback((mode: string, el: HTMLButtonElement | null) => {
    if (el) {
      optionRefs.current.set(mode, el);
    } else {
      optionRefs.current.delete(mode);
    }
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative shrink-0"
      style={{ height: SORT_MODE_SELECTOR_HEIGHT }}
      onBlur={handleBlur}
      onKeyDown={handleContainerKeyDown}
      data-testid="sort-mode-selector"
    >
      <Tooltip content={t("contentList.sortMode")} placement="bottom" wrapperStyle={{ height: "100%" }}>
        <button
          type="button"
          className={[
            "flex items-center gap-1.5 h-full px-3 text-sm font-semibold whitespace-nowrap perfect-flat",
            "border border-border/20 rounded-l-xl",
            open ? "bg-secondary text-background" : "bg-surface text-foreground hover:bg-surface-variant",
            "transition-colors duration-200",
            disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer",
          ].join(" ")}
          onClick={handleToggle}
          onMouseDown={(e) => e.preventDefault()}
          disabled={disabled}
          aria-label={t("contentList.sortMode")}
          aria-expanded={open}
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
          <span className="truncate">{t(currentOption.labelKey)}</span>
          <svg
            className={["w-3 h-3 ml-auto shrink-0 transition-transform duration-200", open ? "rotate-180" : ""].join(
              " ",
            )}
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

      {open && (
        <div
          role="listbox"
          aria-label={t("contentList.sortMode")}
          className="absolute right-0 top-full mt-2 z-30 min-w-[140px] rounded-xl border border-border/20 bg-surface-variant perfect-flat overflow-hidden"
          data-testid="sort-mode-dropdown"
        >
          {SORT_OPTIONS.map((option, index) => {
            const isActive = option.mode === sortMode;
            return (
              <button
                key={option.mode}
                ref={(el) => setOptionRef(option.mode, el)}
                type="button"
                role="option"
                aria-selected={isActive}
                tabIndex={-1}
                className={[
                  "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat",
                  "flex items-center justify-between gap-3",
                  isActive ? "bg-secondary font-bold" : "text-foreground/70 hover:bg-primary",
                ].join(" ")}
                onClick={() => handleSelect(option.mode)}
                onKeyDown={(e) => handleOptionKeyDown(e, index)}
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
  );
};
