import type { OverlayDirection, MenuLayout, PanelLayout } from "./types";
import {
  OVERLAY_GAP_PX,
  PANEL_VIEWPORT_MARGIN_PX,
  MENU_MIN_VISIBLE_HEIGHT_PX,
  PANEL_MIN_VISIBLE_HEIGHT_PX,
  PANEL_DIRECTION_SWITCH_THRESHOLD_PX,
  MENU_FALLBACK_HEIGHT_PX,
  PANEL_FALLBACK_HEIGHT_PX,
  MENU_FALLBACK_WIDTH_PX,
  PANEL_FALLBACK_WIDTH_PX,
} from "./constants";

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

export function resolveOverlayDirection(
  triggerRect: Pick<DOMRect, "top" | "bottom">,
  overlayHeight: number,
  viewportHeight: number,
): OverlayDirection {
  const requiredSpace = overlayHeight + OVERLAY_GAP_PX;
  const spaceBelow = viewportHeight - triggerRect.bottom;
  const spaceAbove = triggerRect.top;

  if (spaceBelow >= requiredSpace) {
    return "down";
  }
  if (spaceAbove >= requiredSpace) {
    return "up";
  }
  return spaceBelow >= spaceAbove ? "down" : "up";
}

export function resolveClampedOverlayPosition(
  left: number,
  top: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const minLeft = PANEL_VIEWPORT_MARGIN_PX;
  const maxLeft = Math.max(PANEL_VIEWPORT_MARGIN_PX, viewportWidth - width - PANEL_VIEWPORT_MARGIN_PX);
  const minTop = PANEL_VIEWPORT_MARGIN_PX;
  const maxTop = Math.max(PANEL_VIEWPORT_MARGIN_PX, viewportHeight - height - PANEL_VIEWPORT_MARGIN_PX);

  return { left: clamp(left, minLeft, maxLeft), top: clamp(top, minTop, maxTop) };
}

function resolveBoundedOverlayMaxHeight(
  availableHeight: number,
  viewportHeight: number,
  minimumPreferredHeight: number,
): number {
  const viewportBound = Math.max(0, viewportHeight - PANEL_VIEWPORT_MARGIN_PX * 2);
  const preferredHeight = Math.max(minimumPreferredHeight, availableHeight);
  return Math.min(preferredHeight, viewportBound);
}

export function calculateMenuLayout(
  triggerRect: DOMRect,
  menuElement: HTMLDivElement | null,
  viewportHeight: number,
  viewportWidth: number,
): { direction: OverlayDirection; layout: MenuLayout } {
  const menuHeight = menuElement?.getBoundingClientRect().height || MENU_FALLBACK_HEIGHT_PX;
  const menuWidth = menuElement?.getBoundingClientRect().width || MENU_FALLBACK_WIDTH_PX;
  const direction = resolveOverlayDirection(triggerRect, menuHeight, viewportHeight);

  const availableBelow = Math.max(0, viewportHeight - triggerRect.bottom - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX);
  const availableAbove = Math.max(0, triggerRect.top - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX);
  const availableHeight = direction === "down" ? availableBelow : availableAbove;
  const maxHeight = resolveBoundedOverlayMaxHeight(availableHeight, viewportHeight, MENU_MIN_VISIBLE_HEIGHT_PX);
  const renderedMenuHeight = Math.min(menuHeight, maxHeight);
  const desiredTop =
    direction === "down" ? triggerRect.bottom + OVERLAY_GAP_PX : triggerRect.top - OVERLAY_GAP_PX - renderedMenuHeight;
  const minTop = PANEL_VIEWPORT_MARGIN_PX;
  const maxTop = Math.max(PANEL_VIEWPORT_MARGIN_PX, viewportHeight - renderedMenuHeight - PANEL_VIEWPORT_MARGIN_PX);
  const top = clamp(desiredTop, minTop, maxTop);

  const desiredLeft = triggerRect.right - menuWidth;
  const minLeft = PANEL_VIEWPORT_MARGIN_PX;
  const maxLeft = Math.max(PANEL_VIEWPORT_MARGIN_PX, viewportWidth - menuWidth - PANEL_VIEWPORT_MARGIN_PX);
  const left = clamp(desiredLeft, minLeft, maxLeft);

  return { direction, layout: { top, left, maxHeight } };
}

export function calculatePanelLayout(
  triggerRect: DOMRect,
  panelElement: HTMLDivElement | null,
  viewportHeight: number,
  viewportWidth: number,
  lockedDirection: OverlayDirection | null,
  allowFlip: boolean,
): { direction: OverlayDirection; layout: PanelLayout; shouldLockDirection: boolean } {
  const panelHeight = panelElement?.getBoundingClientRect().height || PANEL_FALLBACK_HEIGHT_PX;
  const panelWidth = panelElement?.getBoundingClientRect().width || PANEL_FALLBACK_WIDTH_PX;
  const availableBelow = Math.max(0, viewportHeight - triggerRect.bottom - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX);
  const availableAbove = Math.max(0, triggerRect.top - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX);

  let direction = lockedDirection || resolveOverlayDirection(triggerRect, panelHeight, viewportHeight);

  if (allowFlip && lockedDirection) {
    const lockedAvailable = direction === "down" ? availableBelow : availableAbove;
    const alternateDirection: OverlayDirection = direction === "down" ? "up" : "down";
    const alternateAvailable = alternateDirection === "down" ? availableBelow : availableAbove;

    if (
      lockedAvailable < PANEL_MIN_VISIBLE_HEIGHT_PX &&
      alternateAvailable > lockedAvailable + PANEL_DIRECTION_SWITCH_THRESHOLD_PX
    ) {
      direction = alternateDirection;
    }
  }

  const availableHeight = direction === "down" ? availableBelow : availableAbove;
  const maxHeight = resolveBoundedOverlayMaxHeight(availableHeight, viewportHeight, PANEL_MIN_VISIBLE_HEIGHT_PX);
  const renderedPanelHeight = Math.min(panelHeight, maxHeight);
  const desiredTop =
    direction === "down" ? triggerRect.bottom + OVERLAY_GAP_PX : triggerRect.top - OVERLAY_GAP_PX - renderedPanelHeight;
  const minTop = PANEL_VIEWPORT_MARGIN_PX;
  const maxTop = Math.max(PANEL_VIEWPORT_MARGIN_PX, viewportHeight - renderedPanelHeight - PANEL_VIEWPORT_MARGIN_PX);
  const top = clamp(desiredTop, minTop, maxTop);

  const desiredLeft = triggerRect.right - panelWidth;
  const minLeft = PANEL_VIEWPORT_MARGIN_PX;
  const maxLeft = Math.max(PANEL_VIEWPORT_MARGIN_PX, viewportWidth - panelWidth - PANEL_VIEWPORT_MARGIN_PX);
  const left = clamp(desiredLeft, minLeft, maxLeft);

  return { direction, layout: { top, left, maxHeight }, shouldLockDirection: !lockedDirection };
}
