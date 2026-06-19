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
import { Icon } from "../Icon";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  trailing?: ReactNode;
}

interface SelectLiteProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  triggerClassName?: string;
  ariaLabel?: string;
  onOpenChange?: (open: boolean) => void;
}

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
    const visualTop = flipUp ? rect.top - popoverHeight - 4 : rect.bottom + 4;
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
        <span
          className={`flex-1 min-w-0 overflow-hidden text-xs whitespace-nowrap ${selected ? "text-foreground" : "text-foreground-variant"}`}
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
            className="fixed mt-1 p-1 rounded-lg border border-border/20 bg-surface-variant z-[9999] text-xs perfect-flat pointer-events-auto"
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
                  className={`flex items-center gap-2 px-3 py-2 rounded-sm ${option.disabled ? "opacity-40 cursor-not-allowed" : ""} ${isHighlighted && !option.disabled ? "bg-secondary" : "bg-transparent"} ${isSelected ? "text-foreground font-bold" : "text-foreground"} whitespace-nowrap overflow-hidden text-xs transition-colors duration-200`}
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
