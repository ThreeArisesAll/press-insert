const MIN_CONTENT_LIST_HEIGHT = 120;

export const calculateContentListHeight = (
  containerHeight: number,
  paddingTop: number,
  paddingBottom: number,
  minHeight: number = MIN_CONTENT_LIST_HEIGHT,
): number => {
  // ponytail: guard against NaN/Infinity — Math.max(min, NaN) yields NaN.
  if (!Number.isFinite(containerHeight) || !Number.isFinite(paddingTop) || !Number.isFinite(paddingBottom)) {
    return minHeight;
  }
  return Math.max(minHeight, Math.floor(containerHeight - paddingTop - paddingBottom));
};

export { MIN_CONTENT_LIST_HEIGHT };
