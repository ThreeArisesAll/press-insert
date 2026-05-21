const MIN_CONTENT_LIST_HEIGHT = 120;

export const calculateContentListHeight = (
  containerHeight: number,
  paddingTop: number,
  paddingBottom: number,
  minHeight: number = MIN_CONTENT_LIST_HEIGHT,
): number => {
  const safeContainerHeight = Number.isFinite(containerHeight) ? containerHeight : 0;
  const safePaddingTop = Number.isFinite(paddingTop) ? paddingTop : 0;
  const safePaddingBottom = Number.isFinite(paddingBottom) ? paddingBottom : 0;
  const safeMinHeight = Number.isFinite(minHeight) ? minHeight : MIN_CONTENT_LIST_HEIGHT;

  const availableHeight = Math.floor(safeContainerHeight - safePaddingTop - safePaddingBottom);
  return Math.max(safeMinHeight, availableHeight);
};

export { MIN_CONTENT_LIST_HEIGHT };
