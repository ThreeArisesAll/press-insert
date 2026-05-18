/**
 * SortModeSelector 组件
 *
 * 内容列表排序模式切换下拉选择器。
 * 提供四种排序模式：手动排序、按类型、按 Rapid ID、按内容。
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import type { SortMode } from "../../utils/contentReorder";
import { Tooltip } from "../Tooltip";
import { SORT_MODE_SELECTOR_HEIGHT } from "./constants";

interface SortModeOption {
  mode: SortMode;
  labelKey: string;
  descKey: string;
}

const SORT_OPTIONS: SortModeOption[] = [
  { mode: "manual", labelKey: "contentList.sortManual", descKey: "contentList.sortManualDesc" },
  {
    mode: "content-type",
    labelKey: "contentList.sortByType",
    descKey: "contentList.sortByTypeDesc",
  },
  {
    mode: "rapid-id",
    labelKey: "contentList.sortByRapidId",
    descKey: "contentList.sortByRapidIdDesc",
  },
  {
    mode: "content",
    labelKey: "contentList.sortByContent",
    descKey: "contentList.sortByContentDesc",
  },
];

interface SortModeSelectorProps {
  sortMode: SortMode;
  onChange: (mode: SortMode) => void;
  /** True when there are no contents — selector may be hidden or disabled */
  disabled?: boolean;
}

export const SortModeSelector: React.FC<SortModeSelectorProps> = ({
  sortMode,
  onChange,
  disabled = false,
}) => {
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
      containerRef.current
        ?.querySelector<HTMLButtonElement>('[data-testid="sort-mode-toggle"]')
        ?.focus();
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
        containerRef.current
          ?.querySelector<HTMLButtonElement>('[data-testid="sort-mode-toggle"]')
          ?.focus();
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
      <Tooltip
        content={t("contentList.sortMode")}
        placement="bottom"
        wrapperStyle={{ height: "100%" }}
      >
        <button
          type="button"
          className={[
            "flex items-center gap-1.5 h-full px-3 text-sm font-semibold whitespace-nowrap perfect-flat min-w-[104px]",
            "border border-border/20 rounded-l-xl",
            open
              ? "bg-secondary text-background"
              : "bg-surface text-foreground hover:bg-surface-variant",
            "transition-colors duration-200",
            disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer",
          ].join(" ")}
          onClick={handleToggle}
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
            className={[
              "w-3 h-3 ml-auto shrink-0 transition-transform duration-200",
              open ? "rotate-180" : "",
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

      {open && (
        <div
          role="listbox"
          aria-label={t("contentList.sortMode")}
          className={[
            "absolute right-0 z-20 mt-2 w-[160px]",
            "bg-surface-variant border border-border/20 rounded-xl",
            "overflow-hidden",
          ].join(" ")}
          data-testid="sort-mode-dropdown"
        >
          <div className="overflow-y-auto p-1 scrollbar-hide">
            {SORT_OPTIONS.map((option, index, array) => {
              const isActive = option.mode === sortMode;
              const isFirst = index === 0;
              const isLast = index === array.length - 1;
              return (
                <button
                  key={option.mode}
                  ref={(el) => setOptionRef(option.mode, el)}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  tabIndex={-1}
                  className={[
                    "flex flex-col items-start w-full px-2.5 py-1.5 text-left",
                    "transition-colors duration-200 perfect-flat",
                    isFirst ? "rounded-t-sm" : isLast ? "rounded-b-sm" : "",
                    isActive ? "bg-secondary text-background" : "text-foreground hover:bg-primary",
                  ].join(" ")}
                  onClick={() => handleSelect(option.mode)}
                  onKeyDown={(e) => handleOptionKeyDown(e, index)}
                  data-testid={`sort-mode-option-${option.mode}`}
                >
                  <span className="text-xs font-medium">{t(option.labelKey)}</span>
                  <span
                    className={[
                      "text-[11px] mt-0.5",
                      isActive ? "text-background/70" : "text-foreground/70",
                    ].join(" ")}
                  >
                    {t(option.descKey)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
