import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useState,
  useRef,
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
} from "react";
import { createPortal } from "react-dom";

export type TooltipPlacement = "top" | "bottom" | "left" | "right";
export type TooltipTriggerAnchor = "child" | "wrapper";

export interface TooltipProps {
  content: string | ReactNode;
  children: ReactElement;
  placement?: TooltipPlacement;
  delay?: number;
  className?: string;
  wrapperClassName?: string;
  wrapperStyle?: CSSProperties;
  triggerAnchor?: TooltipTriggerAnchor;
  anchorSelector?: string;
}

const TOOLTIP_ID_PREFIX = "tooltip-";
const TOOLTIP_OFFSET = 8;
const TOOLTIP_VIEWPORT_MARGIN = 16;

const CSS_CLASSES = { TOOLTIP: "tooltip", PERFECT_FLAT: "perfect-flat", VISIBLE: "visible" } as const;

const PLACEMENT_FALLBACKS: Record<TooltipPlacement, TooltipPlacement[]> = {
  top: ["bottom", "right", "left"],
  bottom: ["top", "right", "left"],
  left: ["top", "bottom", "right"],
  right: ["top", "bottom", "left"],
};

const OVERFLOW_WEIGHT = 1000;
const DISPLACEMENT_WEIGHT = 2;
const ALIGNMENT_WEIGHT = 0.35;
const AXIS_SWITCH_WEIGHT = 80;
const FALLBACK_WEIGHT = 120;
const VERTICAL_PRIORITY_PENALTY = 240;

interface TooltipSize {
  width: number;
  height: number;
}

interface ViewportMetrics {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
}

function getViewportMetrics(): ViewportMetrics {
  const documentElement = document.documentElement;

  return {
    width: window.innerWidth || documentElement.clientWidth,
    height: window.innerHeight || documentElement.clientHeight,
    scrollX: window.scrollX ?? window.pageXOffset ?? documentElement.scrollLeft ?? 0,
    scrollY: window.scrollY ?? window.pageYOffset ?? documentElement.scrollTop ?? 0,
  };
}

function calculateIdealPosition(
  placement: TooltipPlacement,
  triggerRect: DOMRect,
  tooltipSize: TooltipSize,
  viewport: ViewportMetrics,
): { top: number; left: number } {
  const triggerLeftInDocument = triggerRect.left + viewport.scrollX;
  const triggerTopInDocument = triggerRect.top + viewport.scrollY;
  const triggerRightInDocument = triggerRect.right + viewport.scrollX;
  const triggerBottomInDocument = triggerRect.bottom + viewport.scrollY;

  let top = 0;
  let left = 0;

  switch (placement) {
    case "top":
      top = triggerTopInDocument - tooltipSize.height - TOOLTIP_OFFSET;
      left = triggerLeftInDocument + (triggerRect.width - tooltipSize.width) / 2;
      break;
    case "bottom":
      top = triggerBottomInDocument + TOOLTIP_OFFSET;
      left = triggerLeftInDocument + (triggerRect.width - tooltipSize.width) / 2;
      break;
    case "left":
      top = triggerTopInDocument + (triggerRect.height - tooltipSize.height) / 2;
      left = triggerLeftInDocument - tooltipSize.width - TOOLTIP_OFFSET;
      break;
    case "right":
      top = triggerTopInDocument + (triggerRect.height - tooltipSize.height) / 2;
      left = triggerRightInDocument + TOOLTIP_OFFSET;
      break;
  }

  return { top: top - viewport.scrollY, left: left - viewport.scrollX };
}

function clampToViewport(
  top: number,
  left: number,
  tooltipSize: TooltipSize,
  viewport: ViewportMetrics,
): { top: number; left: number } {
  const min = TOOLTIP_VIEWPORT_MARGIN;
  const maxLeft = viewport.width - tooltipSize.width - TOOLTIP_VIEWPORT_MARGIN;
  const maxTop = viewport.height - tooltipSize.height - TOOLTIP_VIEWPORT_MARGIN;

  const clampedLeft =
    maxLeft >= min ? Math.min(Math.max(left, min), maxLeft) : (viewport.width - tooltipSize.width) / 2;

  const clampedTop = maxTop >= min ? Math.min(Math.max(top, min), maxTop) : (viewport.height - tooltipSize.height) / 2;

  return { top: clampedTop, left: clampedLeft };
}

function getOverflowDistance(top: number, left: number, tooltipSize: TooltipSize, viewport: ViewportMetrics): number {
  const min = TOOLTIP_VIEWPORT_MARGIN;
  const maxRight = viewport.width - TOOLTIP_VIEWPORT_MARGIN;
  const maxBottom = viewport.height - TOOLTIP_VIEWPORT_MARGIN;

  const overflowTop = Math.max(0, min - top);
  const overflowLeft = Math.max(0, min - left);
  const overflowBottom = Math.max(0, top + tooltipSize.height - maxBottom);
  const overflowRight = Math.max(0, left + tooltipSize.width - maxRight);

  return overflowTop + overflowLeft + overflowBottom + overflowRight;
}

function getPlacementAxis(placement: TooltipPlacement): "vertical" | "horizontal" {
  return placement === "top" || placement === "bottom" ? "vertical" : "horizontal";
}

function getPlacementOrder(preferredPlacement: TooltipPlacement): TooltipPlacement[] {
  return [preferredPlacement, ...PLACEMENT_FALLBACKS[preferredPlacement]];
}

function getAlignmentDistance(
  placement: TooltipPlacement,
  triggerRect: DOMRect,
  top: number,
  left: number,
  tooltipSize: TooltipSize,
): number {
  if (placement === "top" || placement === "bottom") {
    const tooltipCenterX = left + tooltipSize.width / 2;
    const triggerCenterX = triggerRect.left + triggerRect.width / 2;
    return Math.abs(tooltipCenterX - triggerCenterX);
  }

  const tooltipCenterY = top + tooltipSize.height / 2;
  const triggerCenterY = triggerRect.top + triggerRect.height / 2;
  return Math.abs(tooltipCenterY - triggerCenterY);
}

function findBestPlacement(
  preferredPlacement: TooltipPlacement,
  triggerRect: DOMRect,
  tooltipSize: TooltipSize,
  viewport: ViewportMetrics,
): { top: number; left: number; placement: TooltipPlacement } {
  const placementsToTry = getPlacementOrder(preferredPlacement);
  const preferredAxis = getPlacementAxis(preferredPlacement);
  const scoredCandidates = placementsToTry.map((placement, index) => {
    const ideal = calculateIdealPosition(placement, triggerRect, tooltipSize, viewport);
    const clamped = clampToViewport(ideal.top, ideal.left, tooltipSize, viewport);
    const overflow = getOverflowDistance(clamped.top, clamped.left, tooltipSize, viewport);
    const displacement = Math.abs(clamped.top - ideal.top) + Math.abs(clamped.left - ideal.left);
    const alignmentDistance = getAlignmentDistance(placement, triggerRect, clamped.top, clamped.left, tooltipSize);
    const currentAxis = getPlacementAxis(placement);
    const axisSwitchPenalty = currentAxis === preferredAxis ? 0 : AXIS_SWITCH_WEIGHT;
    const verticalPriorityPenalty =
      preferredAxis === "vertical" && currentAxis === "horizontal" ? VERTICAL_PRIORITY_PENALTY : 0;

    const score =
      overflow * OVERFLOW_WEIGHT +
      displacement * DISPLACEMENT_WEIGHT +
      alignmentDistance * ALIGNMENT_WEIGHT +
      axisSwitchPenalty +
      verticalPriorityPenalty +
      index * FALLBACK_WEIGHT;

    return { top: clamped.top, left: clamped.left, placement, score, overflow };
  });

  const bestByScore = (candidates: typeof scoredCandidates) => {
    return candidates.reduce((best, current) => (current.score < best.score ? current : best));
  };

  if (preferredAxis === "vertical") {
    const verticalCandidates = scoredCandidates.filter(
      (candidate) => getPlacementAxis(candidate.placement) === "vertical",
    );
    const verticalFitCandidates = verticalCandidates.filter((candidate) => candidate.overflow === 0);

    if (verticalFitCandidates.length > 0) {
      const bestVertical = bestByScore(verticalFitCandidates);
      return { top: bestVertical.top, left: bestVertical.left, placement: bestVertical.placement };
    }
  }

  const bestCandidate = bestByScore(scoredCandidates);
  return { top: bestCandidate.top, left: bestCandidate.left, placement: bestCandidate.placement };
}

export function Tooltip({
  content,
  children,
  placement = "top",
  delay = 200,
  className = "",
  wrapperClassName = "",
  wrapperStyle,
  triggerAnchor = "child",
  anchorSelector,
}: TooltipProps) {
  const [isMounted, setIsMounted] = useState(false);
  const [isShown, setIsShown] = useState(false);
  const [tooltipId] = useState(() => {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return `${TOOLTIP_ID_PREFIX}${crypto.randomUUID()}`;
    }
    return `${TOOLTIP_ID_PREFIX}${Math.random().toString(36).slice(2, 11)}`;
  });
  const timeoutRef = useRef<number | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const hoverActiveRef = useRef(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [actualPlacement, setActualPlacement] = useState<TooltipPlacement>(placement);

  const isShownRef = useRef(false);
  const isMountedRef = useRef(false);
  const leaveTimerRef = useRef<number | null>(null);
  const childrenRef = useRef(children);
  childrenRef.current = children;

  const getTriggerElement = useCallback((): HTMLElement | null => {
    const wrapperElement = wrapperRef.current;
    if (!wrapperElement) {
      return null;
    }

    if (anchorSelector) {
      const resolvedAnchor = wrapperElement.closest(anchorSelector);
      if (resolvedAnchor instanceof HTMLElement) {
        return resolvedAnchor;
      }
    }

    if (triggerAnchor === "wrapper") {
      return wrapperElement;
    }

    const childElement = wrapperElement.firstElementChild;
    if (childElement instanceof HTMLElement) {
      return childElement;
    }

    return wrapperElement;
  }, [anchorSelector, triggerAnchor]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
      }
    };
  }, []);

  const computePosition = useCallback((): boolean => {
    const triggerElement = triggerRef.current || getTriggerElement();
    if (!triggerElement) return false;

    const triggerRect = triggerElement.getBoundingClientRect();
    const viewport = getViewportMetrics();

    const tooltipElement = tooltipRef.current;
    if (!tooltipElement) return false;

    const tooltipRect = tooltipElement.getBoundingClientRect();
    const measuredSize = { width: tooltipRect.width, height: tooltipRect.height };

    const bestPosition = findBestPlacement(placement, triggerRect, measuredSize, viewport);

    setPosition({ top: bestPosition.top, left: bestPosition.left });
    setActualPlacement(bestPosition.placement);
    return true;
  }, [placement, getTriggerElement]);

  useLayoutEffect(() => {
    if (!isMounted) return;

    const positioned = computePosition();

    if (!positioned || !hoverActiveRef.current) {
      return;
    }

    setIsShown(true);
    isShownRef.current = true;
  }, [isMounted, computePosition]);

  useEffect(() => {
    if (!isMounted) return;

    let rafId: number | null = null;

    const handleViewportChange = () => {
      if (rafId !== null) {
        return;
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        computePosition();
      });
    };

    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleViewportChange);

      if (triggerRef.current) {
        resizeObserver.observe(triggerRef.current);
      }
      if (tooltipRef.current) {
        resizeObserver.observe(tooltipRef.current);
      }
    }

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
      resizeObserver?.disconnect();
    };
  }, [isMounted, computePosition]);

  const handleMouseEnter = useCallback(() => {
    hoverActiveRef.current = true;

    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }

    const triggerElement = getTriggerElement();
    if (triggerElement) {
      triggerRef.current = triggerElement;
    }

    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = window.setTimeout(() => {
      if (!hoverActiveRef.current) {
        return;
      }
      if (isShownRef.current) {
        return;
      }
      if (isMountedRef.current) {
        if (computePosition()) {
          setIsShown(true);
          isShownRef.current = true;
        }
        return;
      }
      setIsMounted(true);
      isMountedRef.current = true;
    }, delay);
  }, [delay, getTriggerElement, computePosition]);

  const handleMouseLeave = useCallback(() => {
    hoverActiveRef.current = false;

    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
    }

    if (!isMountedRef.current) {
      triggerRef.current = null;
      isShownRef.current = false;
      setIsShown(false);
      setIsMounted(false);
      return;
    }

    setIsShown(false);
    isShownRef.current = false;

    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      triggerRef.current = null;
      isMountedRef.current = false;
      setIsMounted(false);
    }, 200);
  }, []);

  const handleMouseEnterWrapper = useCallback(
    (e: React.MouseEvent) => {
      handleMouseEnter();
      (childrenRef.current.props as React.HTMLAttributes<Element>).onMouseEnter?.(e);
    },
    [handleMouseEnter],
  );

  const handleMouseLeaveWrapper = useCallback(
    (e: React.MouseEvent) => {
      handleMouseLeave();
      (childrenRef.current.props as React.HTMLAttributes<Element>).onMouseLeave?.(e);
    },
    [handleMouseLeave],
  );

  const tooltipClasses = useMemo(
    () =>
      [
        CSS_CLASSES.TOOLTIP,
        `${CSS_CLASSES.TOOLTIP}-${actualPlacement}`,
        CSS_CLASSES.PERFECT_FLAT,
        isShown ? CSS_CLASSES.VISIBLE : "",
        className,
      ]
        .filter(Boolean)
        .join(" "),
    [actualPlacement, isShown, className],
  );

  const tooltipStyle: CSSProperties = {
    position: "fixed",
    top: `${position.top}px`,
    left: `${position.left}px`,
    zIndex: 9999,
    pointerEvents: "none",
  };

  return (
    <>
      <span
        ref={wrapperRef}
        onMouseEnter={handleMouseEnterWrapper}
        onMouseLeave={handleMouseLeaveWrapper}
        className={wrapperClassName}
        style={{ display: "inline-flex", ...wrapperStyle }}
        aria-describedby={tooltipId}
      >
        {children}
      </span>
      {isMounted &&
        createPortal(
          <div id={tooltipId} ref={tooltipRef} role="tooltip" className={tooltipClasses} style={tooltipStyle}>
            {content}
          </div>,
          document.body,
        )}
    </>
  );
}
