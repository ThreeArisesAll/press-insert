import type { ContentId } from "../types";

/**
 * Resolve which content IDs an ordered-selection action should operate on.
 *
 * If the user triggers an action on any row that is already part of the
 * current ordered selection, the whole ordered selection should act together.
 * Otherwise, preserve legacy single-item behavior.
 */
export function resolveOrderedSelectionActionContentIds(
  contentId: ContentId,
  orderedSelectedContentIds: ContentId[],
): ContentId[] {
  return orderedSelectedContentIds.includes(contentId) ? orderedSelectedContentIds : [contentId];
}

/**
 * Resolve which content IDs a move action should operate on.
 * Delegates to {@link resolveOrderedSelectionActionContentIds}.
 *
 * @param contentId - The ID of the content row that triggered the move.
 * @param orderedSelectedContentIds - The currently ordered selection of content IDs.
 * @returns The content IDs that the move action should affect.
 */
export function resolveMoveTargetContentIds(contentId: ContentId, orderedSelectedContentIds: ContentId[]): ContentId[] {
  return resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIds);
}

/**
 * Resolve which content IDs an insert action should operate on.
 * Delegates to {@link resolveOrderedSelectionActionContentIds}.
 *
 * @param contentId - The ID of the content row that triggered the insert.
 * @param orderedSelectedContentIds - The currently ordered selection of content IDs.
 * @returns The content IDs that the insert action should affect.
 */
export function resolveInsertTargetContentIds(
  contentId: ContentId,
  orderedSelectedContentIds: ContentId[],
): ContentId[] {
  return resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIds);
}

/**
 * Resolve which content IDs a delete action should operate on.
 * Delegates to {@link resolveOrderedSelectionActionContentIds}.
 *
 * @param contentId - The ID of the content row that triggered the delete.
 * @param orderedSelectedContentIds - The currently ordered selection of content IDs.
 * @returns The content IDs that the delete action should affect.
 */
export function resolveDeleteTargetContentIds(
  contentId: ContentId,
  orderedSelectedContentIds: ContentId[],
): ContentId[] {
  return resolveOrderedSelectionActionContentIds(contentId, orderedSelectedContentIds);
}
