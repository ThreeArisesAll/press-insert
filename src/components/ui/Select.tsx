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
import { ChevronDown, Icon } from "../Icon";

interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  value: string | null;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export interface SelectLiteOption {
  value: string;
  label: string;
  trailing?: ReactNode;
}

interface SelectLiteProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectLiteOption[];
  placeholder?: string;
  triggerClassName?: string;
  ariaLabel?: string;
  onOpenChange?: (open: boolean) => void;
}

const findNextIndex = (length: number, currentIndex: number, step: 1 | -1): number => {
  if (length === 0) return -1;
  return (currentIndex + step + length) % length;
};

export const Select: React.FC<SelectProps> = ({
  value,
  options,
  onChange,
  placeholder: placeholderProp,
  disabled = false,
  className = "",
}) => {
  const { t } = useI18n();
  const placeholder = placeholderProp ?? t("select.placeholder");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const selectedOption = useMemo(() => options.find((option) => option.value === value) ?? null, [options, value]);
  const selectedIndex = useMemo(() => options.findIndex((option) => option.value === value), [options, value]);
  const canInteract = !disabled;

  useEffect(() => {
    if (!isOpen) return;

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
    if (!isOpen) return;
    setActiveIndex(
      selectedIndex >= 0 ? selectedIndex
      : options.length > 0 ? 0
      : -1,
    );
  }, [isOpen, selectedIndex]);

  useEffect(() => {
    if (!canInteract) {
      setIsOpen(false);
    }
  }, [canInteract]);

  const selectOption = useCallback(
    (option: SelectOption) => {
      onChange(option.value);
      setIsOpen(false);
      triggerRef.current?.focus();
    },
    [onChange],
  );

  const handleTriggerClick = useCallback(() => {
    if (!canInteract) return;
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

      if (!canInteract) return;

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
          const startIndex = currentIndex >= 0 ? currentIndex : selectedIndex;
          return findNextIndex(options.length, startIndex, step);
        });
        return;
      }

      if ((event.key === "Enter" || event.key === " ") && isOpen) {
        const nextIndex =
          activeIndex >= 0 ? activeIndex
          : options.length > 0 ? 0
          : -1;
        if (nextIndex >= 0) {
          event.preventDefault();
          event.stopPropagation();
          stopGlobalKeydownDispatch(event.nativeEvent);
          selectOption(options[nextIndex]);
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
    [activeIndex, canInteract, isOpen, selectOption, selectedIndex, options],
  );

  const displayLabel = selectedOption?.label ?? (options.length === 0 ? t("select.noOptions") : placeholder);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-disabled={disabled}
        disabled={disabled}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        className={`
          w-full p-4 bg-surface rounded-xl transition-all duration-200 perfect-flat
          text-left flex items-center justify-between text-xs gap-2
          ${disabled ? "opacity-40 cursor-not-allowed" : "opacity-100"}
          ${className}
        `}
      >
        <span
          className={
            disabled ? "text-foreground"
            : selectedOption ?
              "text-foreground"
            : "text-foreground-variant"
          }
        >
          {displayLabel}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-foreground transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && canInteract && (
        <div className="absolute left-0 right-0 mt-2 z-20 rounded-sm bg-surface overflow-hidden perfect-flat">
          <ul role="listbox" className="max-h-40 overflow-y-auto scrollbar-hide">
            {options.map((option, index) => {
              const isSelected = option.value === value;
              const isActive = index === activeIndex;

              return (
                <li key={`${option.value}-${option.label}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      selectOption(option);
                    }}
                    onClick={(event) => event.preventDefault()}
                    className={`
                      w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center justify-between gap-2 cursor-pointer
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
        </div>
      )}
    </div>
  );
};

const DEFAULT_TRIGGER_CLASSES =
  "inline-flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg bg-surface-variant text-foreground text-left min-w-[280px]";

export function SelectLite({
  value,
  onChange,
  options,
  placeholder,
  triggerClassName,
  ariaLabel,
  onOpenChange,
}: SelectLiteProps) {
  const [open, setOpen] = useState(false);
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
    const initial = options.findIndex((opt) => opt.value === value);
    setHighlight(
      initial >= 0 ? initial
      : options.length > 0 ? 0
      : -1,
    );
    portalContainerRef.current = triggerRef.current?.parentElement ?? document.body;
    setOpen(true);
    onOpenChange?.(true);
  };

  const closeMenu = () => {
    if (!open) return;
    onOpenChange?.(false);
    setOpen(false);
    setHighlight(-1);
    setAnchor(null);
  };

  const selectIndex = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    closeMenu();
    triggerRef.current?.focus();
  };
  const moveHighlight = (direction: 1 | -1) => {
    const next = findNextIndex(options.length, highlight, direction);
    if (next >= 0) setHighlight(next);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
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

  const triggerClasses = `${DEFAULT_TRIGGER_CLASSES} ${triggerClassName ?? ""}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClasses}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span className="flex-1 min-w-0 overflow-hidden text-xs whitespace-nowrap text-foreground">{displayLabel}</span>
        <ChevronDown
          className={`w-4 h-4 text-foreground transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open &&
        anchor &&
        createPortal(
          <div
            ref={setPopoverRef}
            role="listbox"
            className="fixed overflow-hidden rounded-sm bg-surface z-[9999] text-xs perfect-flat pointer-events-auto"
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
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors duration-200 perfect-flat ${
                    isSelected ? "bg-secondary text-foreground font-semibold"
                    : isHighlighted ? "bg-primary text-foreground"
                    : "bg-transparent text-foreground hover:bg-primary"
                  }`}
                  onMouseEnter={() => setHighlight(index)}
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
