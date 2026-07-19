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
  avoidCollisions?: boolean;
}

const DEFAULT_DELAY = 200;
const SIDE_OFFSET = 10;

const TOOLTIP_SIDE = { top: "top", bottom: "bottom", left: "left", right: "right" } as const;

export function Tooltip({
  content,
  children,
  placement = "top",
  delay = DEFAULT_DELAY,
  className = "",
  wrapperClassName = "",
  wrapperStyle,
  avoidCollisions = true,
}: TooltipProps) {
  const side = TOOLTIP_SIDE[placement];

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
            align="center"
            avoidCollisions={avoidCollisions}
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
