/**
 * SortModeSelector 组件
 *
 * 内容列表排序模式切换下拉选择器。
 * 提供四种排序模式：手动排序、按类型、按 Rapid ID、按正文。
 */
import React, { useCallback, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import type { SortMode } from "../../utils/contentReorder";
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

  const currentOption = SORT_OPTIONS.find((opt) => opt.mode === sortMode) ?? SORT_OPTIONS[0];

  const handleToggle = useCallback(() => {
    if (disabled) return;
    setOpen((prev) => !prev);
  }, [disabled]);

  const handleSelect = useCallback(
    (mode: SortMode) => {
      onChange(mode);
      setOpen(false);
    },
    [onChange],
  );

  const handleBlur = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    if (!containerRef.current?.contains(e.relatedTarget as Node)) {
      setOpen(false);
    }
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative"
      style={{ height: SORT_MODE_SELECTOR_HEIGHT }}
      onBlur={handleBlur}
      data-testid="sort-mode-selector"
    >
      <button
        type="button"
        className={[
          "flex items-center gap-1.5 w-full h-full px-2 text-xs",
          "text-foreground-variant hover:text-foreground",
          "bg-surface hover:bg-surface-hover active:bg-surface-active",
          "rounded-md transition-colors duration-150",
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
            "w-3 h-3 ml-auto shrink-0 transition-transform duration-150",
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

      {open && (
        <div
          role="listbox"
          aria-label={t("contentList.sortMode")}
          className={[
            "absolute left-0 right-0 z-20 mt-1",
            "bg-surface border border-border rounded-md shadow-lg",
            "overflow-hidden",
          ].join(" ")}
          data-testid="sort-mode-dropdown"
        >
          {SORT_OPTIONS.map((option) => {
            const isActive = option.mode === sortMode;
            return (
              <button
                key={option.mode}
                type="button"
                role="option"
                aria-selected={isActive}
                className={[
                  "flex flex-col items-start w-full px-2.5 py-1.5 text-left",
                  "transition-colors duration-100",
                  isActive
                    ? "bg-accent/10 text-accent"
                    : "text-foreground hover:bg-surface-hover active:bg-surface-active",
                ].join(" ")}
                onClick={() => handleSelect(option.mode)}
                data-testid={`sort-mode-option-${option.mode}`}
              >
                <span className="text-xs font-medium">{t(option.labelKey)}</span>
                <span className="text-[11px] text-foreground-variant mt-0.5">
                  {t(option.descKey)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
