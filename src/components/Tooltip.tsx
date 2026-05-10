/**
 * Tooltip Component
 *
 * A custom tooltip component that replaces the native browser tooltip.
 * Provides consistent styling, positioning, and timing across all platforms.
 *
 * Features:
 * - Customizable position (top, bottom, left, right)
 * - Smart positioning: automatically flips to avoid viewport overflow
 * - Configurable delay before showing
 * - Accessible with ARIA attributes
 * - Follows project design system (CSS variables, no box-shadow, 200ms transitions)
 *
 * @example
 * ```tsx
 * <Tooltip content="This is a tooltip">
 *   <button>Hover me</button>
 * </Tooltip>
 * ```
 */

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

// ============================================================================
// Types
// ============================================================================

export type TooltipPlacement = "top" | "bottom" | "left" | "right";
export type TooltipTriggerAnchor = "child" | "wrapper";

export interface TooltipProps {
  /** The content to display in the tooltip */
  content: string | ReactNode;
  /** The element that triggers the tooltip */
  children: ReactElement;
  /** Position of the tooltip relative to the trigger element */
  placement?: TooltipPlacement;
  /** Delay in milliseconds before showing the tooltip (default: 200) */
  delay?: number;
  /** Additional CSS class name for the tooltip */
  className?: string;
  /** Additional CSS class name for the trigger wrapper */
  wrapperClassName?: string;
  /** Additional inline style for the trigger wrapper */
  wrapperStyle?: CSSProperties;
  /** Anchor used for tooltip positioning (default: child) */
  triggerAnchor?: TooltipTriggerAnchor;
  /** Optional CSS selector to resolve anchor from wrapper via closest() */
  anchorSelector?: string;
}

// ============================================================================
// Constants
// ============================================================================

const TOOLTIP_ID_PREFIX = "tooltip-";
const TOOLTIP_OFFSET = 8; // Distance from trigger element
const TOOLTIP_VIEWPORT_MARGIN = 16; // Minimum distance from viewport edges

// CSS class constants
const CSS_CLASSES = {
  TOOLTIP: "tooltip",
  PERFECT_FLAT: "perfect-flat",
  VISIBLE: "visible",
} as const;

// Fallback placement order for each preferred placement
// Prefer vertical (top/bottom) over horizontal for icon buttons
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

// ============================================================================
// Helper Functions
// ============================================================================

function getViewportMetrics(): ViewportMetrics {
  const documentElement = document.documentElement;

  return {
    width: window.innerWidth || documentElement.clientWidth,
    height: window.innerHeight || documentElement.clientHeight,
    scrollX: window.scrollX ?? window.pageXOffset ?? documentElement.scrollLeft ?? 0,
    scrollY: window.scrollY ?? window.pageYOffset ?? documentElement.scrollTop ?? 0,
  };
}

/**
 * Compute the ideal (unclamped) tooltip position in viewport coordinates.
 * Scroll offsets are included in the math to keep calculations stable when the
 * page or nested scroll containers move.
 */
function calculateIdealPosition(
  placement: TooltipPlacement,
  triggerRect: DOMRect,
  tooltipSize: TooltipSize,
  viewport: ViewportMetrics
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

  return {
    top: top - viewport.scrollY,
    left: left - viewport.scrollX,
  };
}

function clampToViewport(
  top: number,
  left: number,
  tooltipSize: TooltipSize,
  viewport: ViewportMetrics
): { top: number; left: number } {
  const min = TOOLTIP_VIEWPORT_MARGIN;
  const maxLeft = viewport.width - tooltipSize.width - TOOLTIP_VIEWPORT_MARGIN;
  const maxTop = viewport.height - tooltipSize.height - TOOLTIP_VIEWPORT_MARGIN;

  const clampedLeft =
    maxLeft >= min
      ? Math.min(Math.max(left, min), maxLeft)
      : (viewport.width - tooltipSize.width) / 2;

  const clampedTop =
    maxTop >= min
      ? Math.min(Math.max(top, min), maxTop)
      : (viewport.height - tooltipSize.height) / 2;

  return { top: clampedTop, left: clampedLeft };
}

function getOverflowDistance(
  top: number,
  left: number,
  tooltipSize: TooltipSize,
  viewport: ViewportMetrics
): number {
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
  // preferredPlacement is never in its own fallback array, and fallback arrays have no duplicates
  return [preferredPlacement, ...PLACEMENT_FALLBACKS[preferredPlacement]];
}

function getAlignmentDistance(
  placement: TooltipPlacement,
  triggerRect: DOMRect,
  top: number,
  left: number,
  tooltipSize: TooltipSize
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

/**
 * Score each placement by overflow, clamping displacement, placement preference,
 * and alignment. Lower score is better.
 */
function findBestPlacement(
  preferredPlacement: TooltipPlacement,
  triggerRect: DOMRect,
  tooltipSize: TooltipSize,
  viewport: ViewportMetrics
): { top: number; left: number; placement: TooltipPlacement } {
  const placementsToTry = getPlacementOrder(preferredPlacement);
  const preferredAxis = getPlacementAxis(preferredPlacement);
  const scoredCandidates = placementsToTry.map((placement, index) => {
    const ideal = calculateIdealPosition(placement, triggerRect, tooltipSize, viewport);
    const clamped = clampToViewport(ideal.top, ideal.left, tooltipSize, viewport);
    // Overflow should be evaluated on final position, not ideal position.
    // This makes clamped top/bottom placements preferred over side flips.
    const overflow = getOverflowDistance(clamped.top, clamped.left, tooltipSize, viewport);
    const displacement = Math.abs(clamped.top - ideal.top) + Math.abs(clamped.left - ideal.left);
    const alignmentDistance = getAlignmentDistance(
      placement,
      triggerRect,
      clamped.top,
      clamped.left,
      tooltipSize
    );
    const currentAxis = getPlacementAxis(placement); // Cache to avoid duplicate call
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

    return {
      top: clamped.top,
      left: clamped.left,
      placement,
      score,
      overflow,
    };
  });

  if (scoredCandidates.length === 0) {
    return { top: 0, left: 0, placement: preferredPlacement };
  }

  const bestByScore = (candidates: typeof scoredCandidates) => {
    return candidates.reduce((best, current) => (current.score < best.score ? current : best));
  };

  // Hard preference: for top/bottom requests, keep the final placement vertical whenever a
  // clamped vertical position can stay inside viewport.
  if (preferredAxis === "vertical") {
    const verticalCandidates = scoredCandidates.filter(
      (candidate) => getPlacementAxis(candidate.placement) === "vertical"
    );
    const verticalFitCandidates = verticalCandidates.filter(
      (candidate) => candidate.overflow === 0
    );

    if (verticalFitCandidates.length > 0) {
      const bestVertical = bestByScore(verticalFitCandidates);
      return { top: bestVertical.top, left: bestVertical.left, placement: bestVertical.placement };
    }
  }

  const bestCandidate = bestByScore(scoredCandidates);
  return { top: bestCandidate.top, left: bestCandidate.left, placement: bestCandidate.placement };
}

// ============================================================================
// Component
// ============================================================================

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
  const tooltipId = useMemo(() => {
    // Use crypto.randomUUID() if available, otherwise fall back to random string
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return `${TOOLTIP_ID_PREFIX}${crypto.randomUUID()}`;
    }
    return `${TOOLTIP_ID_PREFIX}${Math.random().toString(36).slice(2, 11)}`;
  }, []);
  const timeoutRef = useRef<number | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const hoverActiveRef = useRef(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [actualPlacement, setActualPlacement] = useState<TooltipPlacement>(placement);

  // Track whether the tooltip is currently visible to skip redundant show cycles
  const isShownRef = useRef(false);
  // Tracks portal mount state at ref granularity for use inside async callbacks
  const isMountedRef = useRef(false);
  // Timer for delayed unmount after fade-out animation
  const leaveTimerRef = useRef<number | null>(null);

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

  // Clear pending timers on unmount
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

  // Mount hidden tooltip first, then reveal only after precise positioning is ready.
  useLayoutEffect(() => {
    if (!isMounted) return;

    const positioned = computePosition();

    if (!positioned || !hoverActiveRef.current) {
      return;
    }

    setIsShown(true);
    isShownRef.current = true;
  }, [isMounted, computePosition]);

  // Keep tooltip anchored on viewport/layout changes.
  useEffect(() => {
    if (!isMounted) return;

    let rafId: number | null = null;

    const handleViewportChange = () => {
      // Throttle using requestAnimationFrame to avoid excessive calculations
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

  // Handle mouse enter - start delay timer
  const handleMouseEnter = useCallback(() => {
    hoverActiveRef.current = true;

    // Cancel any pending leave (fade-out) timer
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }

    // Get the trigger element
    const triggerElement = getTriggerElement();
    if (triggerElement) {
      triggerRef.current = triggerElement;
    }

    // Clear any existing enter timeout
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = window.setTimeout(() => {
      if (!hoverActiveRef.current) {
        return;
      }
      // Only go through the mount cycle if the tooltip isn't already visible.
      // This prevents a flash when handleMouseEnter fires while the tooltip
      // is already shown (e.g., rapid re-entry).
      if (isShownRef.current) {
        return;
      }
      // If the portal is still mounted (fade-out in progress), reposition and show directly.
      if (isMountedRef.current) {
        computePosition();
        setIsShown(true);
        isShownRef.current = true;
        return;
      }
      setIsMounted(true);
      isMountedRef.current = true;
    }, delay);
  }, [delay, getTriggerElement, computePosition]);

  // Handle mouse leave - start fade-out animation
  const handleMouseLeave = useCallback(() => {
    hoverActiveRef.current = false;

    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
    }

    // If the portal isn't mounted yet (still in delay phase), no animation needed
    if (!isMountedRef.current) {
      triggerRef.current = null;
      isShownRef.current = false;
      setIsShown(false);
      setIsMounted(false);
      return;
    }

    // Start fade-out: remove .visible class (triggers CSS opacity transition)
    setIsShown(false);
    isShownRef.current = false;

    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      triggerRef.current = null;
      isMountedRef.current = false;
      setIsMounted(false);
    }, 200);
  }, []);

  // Create wrapper handlers that call both original and tooltip handlers.
  // children.props is intentionally read at call time (not captured via useMemo)
  // because JSX children get new props objects on every parent render.
  const handleMouseEnterWrapper = useCallback(
    (e: React.MouseEvent) => {
      handleMouseEnter();
      (children.props as React.HTMLAttributes<Element>).onMouseEnter?.(e);
    },
    [handleMouseEnter, children]
  );

  const handleMouseLeaveWrapper = useCallback(
    (e: React.MouseEvent) => {
      handleMouseLeave();
      (children.props as React.HTMLAttributes<Element>).onMouseLeave?.(e);
    },
    [handleMouseLeave, children]
  );

  // Build tooltip CSS classes - use actual placement for arrow direction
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
    [actualPlacement, isShown, className]
  );

  // CSS custom properties for tooltip positioning.
  // Position is always set so the fade-out transition plays in place
  // (not jumping off-screen). Visibility is controlled by the .visible class.
  const tooltipStyle = useMemo(
    () => ({
      position: "fixed" as const,
      top: `${position.top}px`,
      left: `${position.left}px`,
      zIndex: 9999,
      pointerEvents: "none" as const,
    }),
    [position.top, position.left]
  );

  return (
    <>
      <span
        ref={wrapperRef}
        onMouseEnter={handleMouseEnterWrapper}
        onMouseLeave={handleMouseLeaveWrapper}
        className={wrapperClassName}
        style={{
          display: wrapperStyle?.display ?? "inline-flex",
          ...wrapperStyle,
        }}
        aria-describedby={tooltipId}
      >
        {children}
      </span>
      {isMounted &&
        createPortal(
          <div
            id={tooltipId}
            ref={tooltipRef}
            role="tooltip"
            className={tooltipClasses}
            style={tooltipStyle}
          >
            {content}
          </div>,
          document.body
        )}
    </>
  );
}
