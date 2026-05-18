/**
 * Resolve which content IDs an ordered-selection action should operate on.
 *
 * If the user triggers an action on any row that is already part of the
 * current ordered selection, the whole ordered selection should act together.
 * Otherwise, preserve legacy single-item behavior.
 */
export function resolveOrderedSelectionActionContentIds(
  contentId: number,
  orderedSelectedContentIds: number[],
): number[] {
  return orderedSelectedContentIds.includes(contentId) ? orderedSelectedContentIds : [contentId];
}

export function resolveMoveTargetContentIds(
  contentId: number,
  orderedSelectedContentIds: number[],
): number[] {
  return resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIds);
}

export function resolveInsertTargetContentIds(
  contentId: number,
  orderedSelectedContentIds: number[],
): number[] {
  return resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIds);
}

export function resolveDeleteTargetContentIds(
  contentId: number,
  orderedSelectedContentIds: number[],
): number[] {
  return resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIds);
}
