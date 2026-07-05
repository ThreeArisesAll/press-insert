const MIN_CONTENT_LIST_HEIGHT = 120;

export const calculateContentListHeight = (
  containerHeight: number,
  paddingTop: number,
  paddingBottom: number,
  minHeight: number = MIN_CONTENT_LIST_HEIGHT,
): number => Math.max(minHeight, Math.floor(containerHeight - paddingTop - paddingBottom));

export { MIN_CONTENT_LIST_HEIGHT };
