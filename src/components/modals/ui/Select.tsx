import {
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
import { stopGlobalKeydownDispatch } from "../../../hooks/useGlobalKeydown";
import { ChevronDown, Icon } from "../../Icon";

export interface SelectOption {
  value: string;
  label: string;
  trailing?: ReactNode;
}

interface SelectProps {
  value: string | null;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  triggerClassName?: string;
  ariaLabel?: string;
  onOpenChange?: (open: boolean) => void;
}

const findNextIndex = (length: number, currentIndex: number, step: 1 | -1): number => {
  if (length === 0) return -1;
  return (currentIndex + step + length) % length;
};

export function Select({
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  triggerClassName,
  ariaLabel,
  onOpenChange,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState<number>(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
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

  const closeMenu = useCallback(() => {
    setOpen(false);
    setHighlight(-1);
    setAnchor(null);
    onOpenChange?.(false);
  }, [onOpenChange]);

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
  }, [open, closeMenu]);

  useEffect(() => {
    if (disabled) {
      setOpen(false);
    }
  }, [disabled]);

  const openMenu = () => {
    const initial = options.findIndex((opt) => opt.value === value);
    setHighlight(
      initial >= 0 ? initial
      : options.length > 0 ? 0
      : -1,
    );
    setOpen(true);
    onOpenChange?.(true);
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

  const consumeKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    stopGlobalKeydownDispatch(event.nativeEvent);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (event.key === "Tab") {
      if (open) closeMenu();
      return;
    }

    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        consumeKey(event);
        openMenu();
      }
      return;
    }

    if (event.key === "Escape") {
      consumeKey(event);
      closeMenu();
    } else if (event.key === "ArrowDown") {
      consumeKey(event);
      moveHighlight(1);
    } else if (event.key === "ArrowUp") {
      consumeKey(event);
      moveHighlight(-1);
    } else if (event.key === "Enter" || event.key === " ") {
      consumeKey(event);
      if (highlight >= 0) selectIndex(highlight);
    }
  };

  const triggerClasses = `inline-flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg bg-surface-variant text-foreground text-left min-w-[280px] ${triggerClassName ?? ""} ${disabled ? "opacity-40 cursor-not-allowed" : ""}`;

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
        aria-disabled={disabled}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (open) closeMenu();
          else openMenu();
        }}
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
            className="fixed rounded-sm bg-surface z-[9999] text-xs perfect-flat pointer-events-auto scrollbar-hide"
            onClick={(event) => event.preventDefault()}
            style={{
              left: anchor.left,
              top: anchor.top,
              width: anchor.width,
              maxHeight: 400,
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
          document.body,
        )}
    </>
  );
}

export default Select;
