const MIN_CONTENT_LIST_HEIGHT = 120;

/**
 * Compute the list viewport height from a container's client height and paddings.
 * Keeps a minimum height to avoid rendering issues during transient layout states.
 */
export const calculateContentListHeight = (
  containerHeight: number,
  paddingTop: number,
  paddingBottom: number,
  minHeight: number = MIN_CONTENT_LIST_HEIGHT,
  targetBottomGap: number = 0,
): number => {
  const safeContainerHeight = Number.isFinite(containerHeight) ? containerHeight : 0;
  const safePaddingTop = Number.isFinite(paddingTop) ? paddingTop : 0;
  const safePaddingBottom = Number.isFinite(paddingBottom) ? paddingBottom : 0;
  const safeMinHeight = Number.isFinite(minHeight) ? minHeight : MIN_CONTENT_LIST_HEIGHT;
  const safeTargetBottomGap = Number.isFinite(targetBottomGap) ? targetBottomGap : 0;

  const availableHeight = Math.floor(
    safeContainerHeight - safePaddingTop - safePaddingBottom - safeTargetBottomGap,
  );
  return Math.max(safeMinHeight, availableHeight);
};

export { MIN_CONTENT_LIST_HEIGHT };
