/**
 * Resolve which content IDs a move action should operate on.
 *
 * If the user invokes Move on any row that is already part of the current
 * ordered selection, the whole ordered selection should move together.
 * Otherwise, preserve legacy single-item behavior.
 */
export function resolveMoveTargetContentIds(
  contentId: number,
  orderedSelectedContentIds: number[]
): number[] {
  return orderedSelectedContentIds.includes(contentId) ? orderedSelectedContentIds : [contentId];
}
