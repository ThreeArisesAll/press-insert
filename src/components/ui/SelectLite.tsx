// SelectLite — cross-platform unified custom dropdown, replacing native <select> to avoid Win32 ComboBox
// ugly right-angle frame (issue #418) and visual misalignment of WKWebView's native NSPopUpButton.
//
// Design:
// - Trigger is a button (chevron + current value), styles can be overridden via `style`
// - Popover renders to document.body via portal, avoiding parent container overflow:hidden
// - Keyboard: ArrowDown/ArrowUp to switch highlight, Enter to confirm, Esc to close
// - Click outside / scroll outside container closes (popover internal scroll does not close)
// - Closing has .14s exit animation
// - Second positioning via popoverMounted state + useLayoutEffect sync, the full cycle converges
//   before paint to final anchor position, avoiding the flash of "fallback position paint once +
//   real position paint again"
// - CSS `zoom` compensation (key): fontScale.ts scales the page via `html.style.zoom`.
//   WKWebView has a dual standard under zoom: getBoundingClientRect returns post-zoom (visual) coordinates,
//   while position:fixed left/top/width are treated as pre-zoom (layout) coordinates. Directly setting
//   `left=rect.left` would make popover visual position = rect.left × zoom, shifted right by
//   rect.left × (zoom-1) pixels. The fix is to divide visual coordinates by zoom when setting anchor
//   to convert back to layout coordinates, letting the browser render ×zoom back to the correct visual position.
//   See positionPopover for details.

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
  /** Optional: renders to the right of the option label, left of the checkmark (e.g., microphone volume bar). */
  trailing?: ReactNode;
}

interface SelectLiteProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  /** className appended to the trigger button, used for Tailwind style overrides. */
  triggerClassName?: string;
  ariaLabel?: string;
  /** Callback when dropdown opens/closes — lets callers start/stop side effects (e.g., level monitoring) based on open state. */
  onOpenChange?: (open: boolean) => void;
}

const DEFAULT_TRIGGER_CLASSES =
  "inline-flex items-center justify-between gap-2 px-2.5 h-8 text-[12.5px] font-inherit rounded-lg border border-border bg-surface-variant text-foreground cursor-default text-left min-w-[160px]";

const EXIT_ANIM_MS = 140;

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
  // leaving lets popover finish exit animation before unmount (user reported "no shrink animation" — previously unmounted directly)
  const [leaving, setLeaving] = useState(false);
  const [highlight, setHighlight] = useState<number>(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number } | null>(null);
  // popoverMounted causes useLayoutEffect to trigger positionPopover one more time after popover actually enters the DOM,
  // and the entire cycle happens before paint — see useLayoutEffect comment below.
  const [popoverMounted, setPopoverMounted] = useState(false);

  const selected = useMemo(() => options.find((opt) => opt.value === value), [options, value]);
  const displayLabel = selected?.label ?? placeholder ?? "";

  const positionPopover = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    // popover height uses actual measurement; fallback 280 is only used on first frame when popover hasn't mounted yet.
    const popoverHeight = popoverRef.current?.getBoundingClientRect().height ?? 280;
    // Vertical: default below trigger; if space below is insufficient for popover, flip upward to avoid viewport clipping.
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < popoverHeight + 8 && rect.top > popoverHeight + 8;
    const visualTop = flipUp ? rect.top - popoverHeight - 4 : rect.bottom + 4;
    // popover forced width=trigger.width (see style below), so maxLeft calculated with rect.width;
    // popover not mounted and mounted after two frames have the same left, avoiding first-paint jump.
    const minLeft = 8;
    const maxLeft = Math.max(minLeft, window.innerWidth - rect.width - 8);
    const visualLeft = Math.min(Math.max(rect.left, minLeft), maxLeft);
    // ── CSS zoom compensation (root cause of position offset) ──
    // fontScale scales the page via `document.documentElement.style.zoom` (see fontScale.ts).
    // WKWebView has a dual standard under zoom: getBoundingClientRect returns post-zoom (visual) coordinates,
    // while position:fixed left/top/width are treated as pre-zoom (layout) coordinates, rendered × zoom.
    // If we directly set left=rect.left, popover visual would shift to rect.left × zoom (offset by rect.left×(zoom-1) to the right).
    // Here we divide visual coordinates by zoom to convert back to layout coordinates, letting position:fixed
    // render back to the correct visual position.
    const zoomStr = document.documentElement.style.zoom;
    const zoom = zoomStr ? parseFloat(zoomStr) || 1 : 1;
    setAnchor({ left: visualLeft / zoom, top: visualTop / zoom, width: rect.width / zoom });
  }, []);

  // popover ref callback: called on each popover DOM mount/unmount, only toggles popoverMounted.
  // Real second positioning is triggered by useLayoutEffect taking popoverMounted as dependency — this way the second
  // positionPopover syncs before paint, rather than previous requestAnimationFrame (RAF) which happens
  // after paint, avoiding the double-paint flicker of "first paint with 280 height fallback, then corrected
  // to real height" (flipUp decision may reverse between 280 fallback vs. real height).
  const setPopoverRef = useCallback((node: HTMLDivElement | null) => {
    popoverRef.current = node;
    setPopoverMounted(!!node);
  }, []);

  // Two-phase positioning both sync before paint:
  // 1) open flips false→true: popoverRef is still null, positionPopover uses 280 height as fallback to set
  //    anchor once, letting portal condition `open && anchor` pass and popover enter DOM (avoiding the deadlock
  //    where anchor=null prevented rendering in versions before v1.3.1-8).
  // 2) popoverMounted flips false→true: popoverRef now points to real DOM, positionPopover uses real height
  //    to compute final anchor. The full cycle commit→layoutEffect→re-commit→layoutEffect completes
  //    before browser paint, user sees only one frame at final position, no flicker.
  useLayoutEffect(() => {
    if (!open) return;
    positionPopover();
  }, [open, popoverMounted, positionPopover]);

  // After keyboard ArrowUp/Down changes highlight, scroll the highlighted item into view —
  // so keyboard users can see the current highlight when the dropdown is tall (exceeds maxHeight 280).
  useEffect(() => {
    if (!open || highlight < 0) return;
    const target = popoverRef.current?.querySelector(`[data-option-index="${highlight}"]`) as HTMLElement | null;
    target?.scrollIntoView({ block: "nearest" });
  }, [highlight, open]);

  // Click outside / scroll outside → close. Internal popover scroll keeps it open.
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closeMenu();
    };
    // User scrolls anywhere outside popover (wheel or scroll event) → close.
    // Scrolling inside popover (long list scroll) popover.contains(target) → keep open.
    const handleScrollOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      closeMenu();
    };
    // window resize forces close: repositioning is expensive and most resizes indicate user no longer wants to see popover.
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
    // closeMenu is a stable reference (no React state dependencies), not included in deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const openMenu = () => {
    if (disabled) return;
    const initial = options.findIndex((opt) => opt.value === value && !opt.disabled);
    setHighlight(initial >= 0 ? initial : options.findIndex((opt) => !opt.disabled));
    setLeaving(false);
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
          className={`flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap ${selected ? "text-foreground" : "text-foreground-variant"}`}
        >
          {displayLabel}
        </span>
        <Icon name="chevDown" size={11} />
      </button>
      {open &&
        anchor &&
        createPortal(
          <div
            ref={setPopoverRef}
            role="listbox"
            className="fixed p-1 rounded-[10px] border border-foreground/10 bg-background/94 backdrop-blur-[20px] backdrop-saturate-[1.8] z-[9999] pointer-events-auto font-inherit text-[12.5px]"
            style={{
              left: anchor.left,
              top: anchor.top,
              width: anchor.width,
              maxHeight: 280,
              overflowY: "auto",
              animation:
                leaving ?
                  "pi-select-pop-out .14s cubic-bezier(.4,.0,.7,.2) forwards"
                : "pi-select-pop .14s ease-out both",
              transformOrigin: "top center",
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
                  className={`flex items-center gap-2 px-2.5 py-[7px] rounded-md cursor-default ${option.disabled ? "opacity-45 cursor-not-allowed" : ""} ${isHighlighted && !option.disabled ? "bg-primary/10" : "bg-transparent"} ${isSelected ? "text-primary font-semibold" : "text-foreground font-medium"} whitespace-nowrap overflow-hidden text-ellipsis transition-colors duration-100`}
                  onMouseEnter={() => !option.disabled && setHighlight(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    selectIndex(index);
                  }}
                >
                  <span className="flex-1 min-w-0 overflow-hidden text-ellipsis">{option.label}</span>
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
