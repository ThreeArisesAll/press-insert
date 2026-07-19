import { type CSSProperties, type ReactElement, type ReactNode, useMemo } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

export type TooltipPlacement = "top" | "bottom" | "left" | "right";

export interface TooltipProps {
  content: string | ReactNode;
  children: ReactElement;
  placement?: TooltipPlacement;
  delay?: number;
  className?: string;
  wrapperClassName?: string;
  wrapperStyle?: CSSProperties;
}

// Radix's default `delayDuration` is 700ms; we keep our historical 200ms default
// to match the prior behavior callers expected.
const DEFAULT_DELAY = 200;
// Gap between the trigger and the tooltip content, in pixels. Matches the
// previous hand-rolled offset (TOOLTIP_OFFSET = 8).
const SIDE_OFFSET = 8;

// Radix uses `side="top" | "bottom" | "left" | "right"` — same vocabulary as
// our `TooltipPlacement`. The `as const` keeps the value type as literal
// unions so it satisfies Radix's `side` prop without importing its private
// `Side` type.
const TOOLTIP_SIDE = { top: "top", bottom: "bottom", left: "left", right: "right" } as const;

export function Tooltip({
  content,
  children,
  placement = "top",
  delay = DEFAULT_DELAY,
  className = "",
  wrapperClassName = "",
  wrapperStyle,
}: TooltipProps) {
  const side = TOOLTIP_SIDE[placement];

  // The wrapper span is the Radix Trigger's root element. We keep it as an
  // inline-flex span (overridable via wrapperStyle/wrapperClassName) so
  // existing callers that relied on layout-sensitive wrapper styling
  // (e.g. `flex-1 min-w-0 h-full` in ContentPreview, `h-full` in SearchBar)
  // continue to work without changes.
  const wrapper = useMemo(
    () => (
      <span className={wrapperClassName} style={{ display: "inline-flex", ...wrapperStyle }}>
        {children}
      </span>
    ),
    [children, wrapperClassName, wrapperStyle],
  );

  return (
    <TooltipPrimitive.Provider delayDuration={delay} skipDelayDuration={0}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{wrapper}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={SIDE_OFFSET}
            // `align="center"` matches the previous center-aligned positioning
            // for top/bottom (and is ignored for left/right which default to
            // center on the cross-axis).
            align="center"
            avoidCollisions
            // Keep the tooltip inside the viewport with the same 16px margin
            // the previous clampToViewport enforced.
            collisionPadding={16}
            className={`tooltip perfect-flat ${className}`.trim()}
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
