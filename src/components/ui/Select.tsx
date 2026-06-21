import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n";
import { stopGlobalKeydownDispatch } from "../../hooks/useGlobalKeydown";
import { Icon } from "../Icon";

type SelectValue = string | number;

interface SelectOption {
  value: SelectValue;
  label: string;
  disabled?: boolean;
}

interface SelectProps {
  id?: string;
  value: SelectValue | null;
  options: SelectOption[];
  onChange: (value: SelectValue) => void;
  placeholder?: string;
  emptyLabel?: string;
  noResultsLabel?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
}

export interface SelectLiteOption {
  value: string;
  label: string;
  disabled?: boolean;
  trailing?: ReactNode;
}

interface SelectLiteProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectLiteOption[];
  placeholder?: string;
  disabled?: boolean;
  triggerClassName?: string;
  ariaLabel?: string;
  onOpenChange?: (open: boolean) => void;
}

const findFirstEnabledIndex = (options: SelectOption[] | SelectLiteOption[]): number =>
  options.findIndex((option) => !option.disabled);

const findNextEnabledIndex = (
  options: SelectOption[] | SelectLiteOption[],
  startIndex: number,
  step: 1 | -1,
): number => {
  if (options.length === 0) {
    return -1;
  }

  let currentIndex = startIndex;
  for (let checkedCount = 0; checkedCount < options.length; checkedCount += 1) {
    currentIndex = (currentIndex + step + options.length) % options.length;
    if (!options[currentIndex]?.disabled) {
      return currentIndex;
    }
  }

  return -1;
};

export const Select: React.FC<SelectProps> = ({
  id,
  value,
  options,
  onChange,
  placeholder: placeholderProp,
  emptyLabel: emptyLabelProp,
  noResultsLabel: noResultsLabelProp,
  searchable = false,
  searchPlaceholder: searchPlaceholderProp,
  disabled = false,
  className = "",
  menuClassName = "",
}) => {
  const { t } = useI18n();
  const placeholder = placeholderProp ?? t("select.placeholder");
  const emptyLabel = emptyLabelProp ?? t("select.noOptions");
  const noResultsLabel = noResultsLabelProp ?? t("select.noResults");
  const searchPlaceholder = searchPlaceholderProp ?? t("select.searchPlaceholder");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searchQuery, setSearchQuery] = useState("");

  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const visibleOptions = useMemo(() => {
    if (!searchable || !normalizedSearchQuery) {
      return options;
    }
    return options.filter((option) => option.label.toLowerCase().includes(normalizedSearchQuery));
  }, [normalizedSearchQuery, options, searchable]);

  const selectedOption = useMemo(() => options.find((option) => option.value === value) ?? null, [options, value]);
  const selectedEnabledIndex = useMemo(
    () => visibleOptions.findIndex((option) => option.value === value && !option.disabled),
    [value, visibleOptions],
  );
  const hasEnabledOption = useMemo(() => options.some((option) => !option.disabled), [options]);
  const isTriggerDisabled = disabled || !hasEnabledOption;
  const canInteract = !isTriggerDisabled;
  const listboxId = id ? `${id}-listbox` : undefined;

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery("");
      return;
    }

    setActiveIndex(selectedEnabledIndex >= 0 ? selectedEnabledIndex : findFirstEnabledIndex(visibleOptions));
  }, [isOpen, selectedEnabledIndex]);

  useEffect(() => {
    if (!isOpen || !searchable) {
      return;
    }

    setActiveIndex(findFirstEnabledIndex(visibleOptions));
  }, [searchQuery, searchable]);

  useEffect(() => {
    if (isOpen && searchable) {
      searchInputRef.current?.focus();
    }
  }, [isOpen, searchable]);

  useEffect(() => {
    if (!canInteract) {
      setIsOpen(false);
    }
  }, [canInteract]);

  const selectOption = useCallback(
    (option: SelectOption) => {
      if (option.disabled) {
        return;
      }

      onChange(option.value);
      setIsOpen(false);
      triggerRef.current?.focus();
    },
    [onChange],
  );

  const handleTriggerClick = useCallback(() => {
    if (!canInteract) {
      return;
    }

    setIsOpen((current) => !current);
  }, [canInteract]);

  const handleTriggerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "Tab") {
        setIsOpen(false);
        return;
      }

      if (event.key === "Escape" && isOpen) {
        event.preventDefault();
        event.stopPropagation();
        stopGlobalKeydownDispatch(event.nativeEvent);
        setIsOpen(false);
        return;
      }

      if (!canInteract) {
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        stopGlobalKeydownDispatch(event.nativeEvent);

        if (!isOpen) {
          setIsOpen(true);
          return;
        }

        const step: 1 | -1 = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((currentIndex) => {
          const startIndex = currentIndex >= 0 ? currentIndex : selectedEnabledIndex;
          return findNextEnabledIndex(visibleOptions, startIndex, step);
        });
        return;
      }

      if ((event.key === "Enter" || event.key === " ") && isOpen && activeIndex >= 0) {
        event.preventDefault();
        event.stopPropagation();
        stopGlobalKeydownDispatch(event.nativeEvent);
        selectOption(visibleOptions[activeIndex]);
        return;
      }

      if ((event.key === "Enter" || event.key === " ") && isOpen) {
        const firstEnabledIndex = findFirstEnabledIndex(visibleOptions);
        if (firstEnabledIndex >= 0) {
          event.preventDefault();
          event.stopPropagation();
          stopGlobalKeydownDispatch(event.nativeEvent);
          selectOption(visibleOptions[firstEnabledIndex]);
        }
        return;
      }

      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        stopGlobalKeydownDispatch(event.nativeEvent);
        setIsOpen(true);
      }
    },
    [activeIndex, canInteract, isOpen, selectOption, selectedEnabledIndex, visibleOptions],
  );

  const handleSearchInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        stopGlobalKeydownDispatch(event.nativeEvent);
        setIsOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        stopGlobalKeydownDispatch(event.nativeEvent);

        const step: 1 | -1 = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((currentIndex) => {
          const startIndex = currentIndex >= 0 ? currentIndex : selectedEnabledIndex;
          return findNextEnabledIndex(visibleOptions, startIndex, step);
        });
        return;
      }

      if (event.key === "Enter") {
        const nextIndex = activeIndex >= 0 ? activeIndex : findFirstEnabledIndex(visibleOptions);
        if (nextIndex < 0) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        stopGlobalKeydownDispatch(event.nativeEvent);
        selectOption(visibleOptions[nextIndex]);
      }
    },
    [activeIndex, selectOption, selectedEnabledIndex, visibleOptions],
  );

  const displayLabel = selectedOption?.label ?? (options.length === 0 ? emptyLabel : placeholder);

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-disabled={isTriggerDisabled}
        disabled={isTriggerDisabled}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        className={`
          w-full p-4 bg-surface rounded-xl transition-all duration-200 perfect-flat
          text-left flex items-center justify-between text-xs gap-2
          ${isTriggerDisabled ? "bg-surface-variant cursor-not-allowed" : ""}
          ${className}
        `}
      >
        <span
          className={
            isTriggerDisabled ? "text-foreground"
            : selectedOption ?
              "text-foreground"
            : "text-foreground-variant"
          }
        >
          {displayLabel}
        </span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`w-4 h-4 text-foreground transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {isOpen && canInteract && (
        <div
          className={`
            absolute left-0 right-0 mt-2 z-20 rounded-sm bg-surface-variant overflow-hidden perfect-flat
            ${menuClassName}
          `}
        >
          {searchable && (
            <div className="p-2 border-b border-border/20">
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={handleSearchInputKeyDown}
                placeholder={searchPlaceholder}
                className="w-full px-3 py-2 !rounded-sm bg-background text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
                aria-label={searchPlaceholder}
              />
            </div>
          )}

          {visibleOptions.length === 0 ?
            <p className="px-3 py-2 text-xs text-foreground-variant">{noResultsLabel}</p>
          : <ul id={listboxId} role="listbox" aria-labelledby={id} className="max-h-40 overflow-y-auto scrollbar-hide">
              {visibleOptions.map((option, index) => {
                const isSelected = option.value === value;
                const isActive = index === activeIndex;

                return (
                  <li key={`${String(option.value)}-${option.label}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      onMouseEnter={() => {
                        if (!option.disabled) {
                          setActiveIndex(index);
                        }
                      }}
                      onMouseDown={(event) => {
                        if (option.disabled) {
                          return;
                        }
                        event.preventDefault();
                        event.stopPropagation();
                        selectOption(option);
                      }}
                      onClick={(event) => {
                        event.preventDefault();
                      }}
                      className={`
                        w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center justify-between gap-2
                        ${option.disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}
                        ${
                          isSelected ? "text-foreground font-semibold bg-secondary"
                          : isActive ? "bg-primary"
                          : "hover:bg-primary"
                        }
                      `}
                    >
                      {option.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          }
        </div>
      )}
    </div>
  );
};

const DEFAULT_TRIGGER_CLASSES =
  "inline-flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg bg-surface-variant text-foreground text-left min-w-[280px]";

const EXIT_ANIM_MS = 200;

export function SelectLite({
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  triggerClassName,
  ariaLabel,
  onOpenChange,
}: SelectLiteProps) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [highlight, setHighlight] = useState<number>(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const portalContainerRef = useRef<HTMLElement>(document.body);
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number } | null>(null);
  const [popoverMounted, setPopoverMounted] = useState(false);
  const selected = useMemo(() => options.find((opt) => opt.value === value), [options, value]);
  const displayLabel = selected?.label ?? placeholder ?? "";
  const positionPopover = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popoverHeight = popoverRef.current?.getBoundingClientRect().height ?? 280;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < popoverHeight + 8 && rect.top > popoverHeight + 8;
    const visualTop = flipUp ? rect.top - popoverHeight - 8 : rect.bottom + 8;
    const minLeft = 8;
    const maxLeft = Math.max(minLeft, window.innerWidth - rect.width - 8);
    const visualLeft = Math.min(Math.max(rect.left, minLeft), maxLeft);
    const zoomStr = document.documentElement.style.zoom;
    const zoom = zoomStr ? parseFloat(zoomStr) || 1 : 1;
    setAnchor({ left: visualLeft / zoom, top: visualTop / zoom, width: rect.width / zoom });
  }, []);
  const setPopoverRef = useCallback((node: HTMLDivElement | null) => {
    popoverRef.current = node;
    setPopoverMounted(!!node);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    positionPopover();
  }, [open, popoverMounted, positionPopover]);

  useEffect(() => {
    if (!open || highlight < 0) return;
    const target = popoverRef.current?.querySelector(`[data-option-index="${highlight}"]`) as HTMLElement | null;
    target?.scrollIntoView({ block: "nearest" });
  }, [highlight, open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleScrollOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleResize = () => closeMenu();

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("scroll", handleScrollOutside, { capture: true, passive: true });
    window.addEventListener("wheel", handleScrollOutside, { capture: true, passive: true });
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("scroll", handleScrollOutside, true);
      window.removeEventListener("wheel", handleScrollOutside, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [open]);

  const openMenu = () => {
    if (disabled) return;
    const initial = options.findIndex((opt) => opt.value === value && !opt.disabled);
    setHighlight(initial >= 0 ? initial : options.findIndex((opt) => !opt.disabled));
    setLeaving(false);
    portalContainerRef.current = triggerRef.current?.parentElement ?? document.body;
    setOpen(true);
    onOpenChange?.(true);
  };

  const closeMenu = () => {
    if (!open) return;
    onOpenChange?.(false);
    setLeaving(true);
    window.setTimeout(() => {
      setOpen(false);
      setLeaving(false);
      setHighlight(-1);
      setAnchor(null);
    }, EXIT_ANIM_MS);
  };

  const selectIndex = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    closeMenu();
    triggerRef.current?.focus();
  };
  const moveHighlight = (direction: 1 | -1) => {
    if (options.length === 0) return;
    let next = highlight;
    for (let i = 0; i < options.length; i += 1) {
      next = (next + direction + options.length) % options.length;
      if (!options[next]?.disabled) {
        setHighlight(next);
        return;
      }
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveHighlight(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveHighlight(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (highlight >= 0) selectIndex(highlight);
    } else if (event.key === "Tab") {
      closeMenu();
    }
  };

  const triggerClasses = `${DEFAULT_TRIGGER_CLASSES} ${triggerClassName ?? ""} ${disabled ? "opacity-40 cursor-not-allowed" : ""}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClasses}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-disabled={disabled}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span className="flex-1 min-w-0 overflow-hidden text-xs whitespace-nowrap text-foreground">{displayLabel}</span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`w-4 h-4 text-foreground transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open &&
        anchor &&
        createPortal(
          <div
            ref={setPopoverRef}
            role="listbox"
            className="fixed overflow-hidden rounded-sm bg-surface-variant z-[9999] text-xs perfect-flat pointer-events-auto border border-border/20"
            onClick={(event) => event.preventDefault()}
            style={{
              left: anchor.left,
              top: anchor.top,
              width: anchor.width,
              maxHeight: 280,
              overflowY: "auto",
              transformOrigin: "top center",
              transform: "translateZ(0)",
            }}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value;
              const isHighlighted = index === highlight;
              return (
                <div
                  key={option.value || `__opt_${index}`}
                  data-option-index={index}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors duration-200 perfect-flat ${option.disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer"} ${
                    isSelected ? "bg-secondary text-foreground font-semibold"
                    : isHighlighted ? "bg-primary text-foreground"
                    : "bg-transparent text-foreground hover:bg-primary"
                  }`}
                  onMouseEnter={() => !option.disabled && setHighlight(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    selectIndex(index);
                  }}
                  onClick={(event) => event.preventDefault()}
                >
                  <span className="flex-1 min-w-0 overflow-hidden text-xs">{option.label}</span>
                  {option.trailing}
                  {isSelected && <Icon name="check" size={12} />}
                </div>
              );
            })}
          </div>,
          portalContainerRef.current,
        )}
    </>
  );
}

export default Select;
