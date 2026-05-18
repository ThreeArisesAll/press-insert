import type { ClientRect } from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";

const LIBRARY_AUTO_SCROLL_EDGE_PX = 56;
const LIBRARY_AUTO_SCROLL_MAX_STEP_PX = 22;

export const getDraggedCenterX = (
  activeRect:
    | {
        initial: ClientRect | null;
        translated: ClientRect | null;
      }
    | null
    | undefined,
  deltaX = 0,
): number | null => {
  const translatedRect = activeRect?.translated;
  if (translatedRect) {
    return (translatedRect.left + translatedRect.right) / 2;
  }

  const initialRect = activeRect?.initial;
  if (initialRect) {
    return (initialRect.left + initialRect.right) / 2 + deltaX;
  }

  return null;
};

export const getPointerClientXFromActivatorEvent = (
  event: Event | null | undefined,
): number | null => {
  if (!event) {
    return null;
  }

  const coordinates = getEventCoordinates(event);
  if (!coordinates || Number.isNaN(coordinates.x)) {
    return null;
  }

  return coordinates.x;
};

export const getPointerClientYFromActivatorEvent = (
  event: Event | null | undefined,
): number | null => {
  if (!event) {
    return null;
  }

  const coordinates = getEventCoordinates(event);
  if (!coordinates || Number.isNaN(coordinates.y)) {
    return null;
  }

  return coordinates.y;
};

export const resolveLibraryInsertionIndex = ({
  activeIndex,
  overIndex,
  itemCount,
  dragCenterX,
  overRect,
}: {
  activeIndex: number;
  overIndex: number;
  itemCount: number;
  dragCenterX: number | null;
  overRect: Pick<ClientRect, "left" | "right"> | null | undefined;
}): number => {
  const fallbackInsertionIndex = activeIndex < overIndex ? overIndex + 1 : overIndex;

  if (dragCenterX == null || !overRect) {
    return Math.max(0, Math.min(fallbackInsertionIndex, itemCount));
  }

  const overMidpointX = (overRect.left + overRect.right) / 2;
  const insertionIndex = overIndex + (dragCenterX > overMidpointX ? 1 : 0);
  return Math.max(0, Math.min(insertionIndex, itemCount));
};

export const getLibraryAutoScrollDelta = (
  dragCenterX: number | null,
  scrollContainerRect: DOMRect,
): number => {
  if (dragCenterX == null || scrollContainerRect.width <= 0) {
    return 0;
  }

  const edge = Math.min(LIBRARY_AUTO_SCROLL_EDGE_PX, scrollContainerRect.width / 3);
  const distanceToLeft = dragCenterX - scrollContainerRect.left;
  const distanceToRight = scrollContainerRect.right - dragCenterX;

  if (distanceToLeft < edge) {
    const intensity = Math.max(0, Math.min(1, (edge - distanceToLeft) / edge));
    return -Math.max(1, Math.round(intensity * LIBRARY_AUTO_SCROLL_MAX_STEP_PX));
  }

  if (distanceToRight < edge) {
    const intensity = Math.max(0, Math.min(1, (edge - distanceToRight) / edge));
    return Math.max(1, Math.round(intensity * LIBRARY_AUTO_SCROLL_MAX_STEP_PX));
  }

  return 0;
};

export const resolveLibraryInsertionIndexFromDraggedCenter = ({
  activeLibraryId,
  dragCenterX,
  orderedLibraryIds,
  getItemRect,
}: {
  activeLibraryId: string;
  dragCenterX: number | null;
  orderedLibraryIds: string[];
  getItemRect: (libraryId: string) => Pick<DOMRect, "left" | "right"> | null;
}): number | null => {
  if (dragCenterX == null) {
    return null;
  }

  const activeIndex = orderedLibraryIds.findIndex((libraryId) => libraryId === activeLibraryId);
  if (activeIndex === -1) {
    return null;
  }

  let countBefore = 0;
  for (const libraryId of orderedLibraryIds) {
    if (libraryId === activeLibraryId) {
      continue;
    }

    const rect = getItemRect(libraryId);
    if (!rect) {
      return null;
    }

    const midpoint = (rect.left + rect.right) / 2;
    if (dragCenterX > midpoint) {
      countBefore += 1;
    }
  }

  return countBefore <= activeIndex ? countBefore : countBefore + 1;
};
