import type { ContentId } from "../types";

export function resolveOrderedSelectionActionContentIds(
  contentId: ContentId,
  orderedSelectedContentIds: ContentId[],
): ContentId[] {
  return orderedSelectedContentIds.includes(contentId) ? orderedSelectedContentIds : [contentId];
}
