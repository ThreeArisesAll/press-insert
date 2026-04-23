import type { ClientRect } from "@dnd-kit/core";

export const getDraggedCenterX = (
  activeRect:
    | {
        initial: ClientRect | null;
        translated: ClientRect | null;
      }
    | null
    | undefined,
  deltaX = 0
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
