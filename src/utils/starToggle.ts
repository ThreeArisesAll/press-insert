import type { Content, ContentId } from "../types";
import type { SearchResultsSortMode } from "./contentSearch";
import { repositionContentsAfterStarToggle } from "./contentPlacement";

/**
 * Resolve which content IDs a star-toggle action should operate on.
 * If the triggered content is part of the current ordered selection, the entire
 * selection is toggled; otherwise only the single triggered content is affected.
 *
 * @param contentId - The ID of the content row that triggered the star toggle.
 * @param orderedSelectedContentIds - The currently ordered selection of content IDs.
 * @returns The content IDs that the star-toggle action should affect.
 */
export function resolveStarToggleTargetContentIds(
  contentId: ContentId,
  orderedSelectedContentIds: ContentId[],
): ContentId[] {
  if (orderedSelectedContentIds.includes(contentId)) {
    return [...orderedSelectedContentIds];
  }

  return [contentId];
}

/**
 * Order target content IDs according to their visible position.
 * Targets found in the visible list are placed in visible order first;
 * any targets not present in the visible list are appended at the end in
 * their original order.
 *
 * @param targetContentIds - The unordered set of content IDs to toggle.
 * @param orderedVisibleContentIds - Content IDs in their current visible/display order.
 * @returns Target content IDs sorted by visible position.
 */
export function orderStarToggleTargetContentIds(
  targetContentIds: ContentId[],
  orderedVisibleContentIds: ContentId[],
): ContentId[] {
  if (targetContentIds.length <= 1) {
    return [...targetContentIds];
  }

  const targetIdSet = new Set(targetContentIds);
  const orderedTargetContentIds = orderedVisibleContentIds.filter((contentId) => targetIdSet.has(contentId));

  if (orderedTargetContentIds.length === targetContentIds.length) {
    return orderedTargetContentIds;
  }

  const orderedTargetIdSet = new Set(orderedTargetContentIds);
  const missingTargetContentIds = targetContentIds.filter((contentId) => !orderedTargetIdSet.has(contentId));

  return [...orderedTargetContentIds, ...missingTargetContentIds];
}

/**
 * Reorder target contents for star-toggle updates based on the search sort mode.
 * When sorting by "global-search-recent", the list is reversed so that the
 * first visible target receives the newest timestamp from sequential backend writes.
 * For other sort modes the original order is preserved.
 *
 * @param targetContents - The contents whose star status will be toggled.
 * @param sortMode - The current search results sort mode.
 * @returns Target contents in the order they should be sent to the backend.
 */
export function orderSearchResultStarToggleUpdates(
  targetContents: Content[],
  sortMode: SearchResultsSortMode,
): Content[] {
  if (sortMode !== "global-search-recent") {
    return [...targetContents];
  }

  // Global search results sort by newest updated_at. Backend star writes are sequential,
  // so reversing visible order lets the first visible target receive the newest timestamp.
  return [...targetContents].reverse();
}

/**
 * Determine the appropriate action label for a star-toggle operation.
 * Returns "Star", "Unstar", or "Toggle Star Status" based on the current
 * starred state of the target contents. Supports i18n via an optional
 * translation function.
 *
 * @param targetContents - The contents whose star status will be toggled.
 * @param t - Optional translation function for i18n label lookup.
 * @returns The action label string to display.
 */
export function getStarToggleActionLabel(targetContents: Content[], t?: (key: string) => string): string {
  const star = t ? t("contentItem.starTooltip") : "Star";
  const unstar = t ? t("contentItem.unstarTooltip") : "Unstar";
  const toggle = t ? t("contentItem.toggleStarStatusTooltip") : "Toggle Star Status";

  if (targetContents.length === 0) {
    return star;
  }

  if (targetContents.length === 1) {
    return targetContents[0].is_starred ? unstar : star;
  }

  const allStarred = targetContents.every((content) => content.is_starred);
  if (allStarred) {
    return unstar;
  }

  const allUnstarred = targetContents.every((content) => !content.is_starred);
  if (allUnstarred) {
    return star;
  }

  return toggle;
}

/**
 * Reposition contents after their star status has been toggled.
 * Processes toggled contents in reverse visible order so that each
 * repositioning step operates on the result of the previous one.
 *
 * @param contents - The current full list of contents.
 * @param updatedContents - The contents with updated star state from the backend.
 * @param targetContentIdsInOrder - The IDs of toggled contents in their visible order.
 * @returns A new contents array with toggled items repositioned.
 */
export function repositionContentsAfterStarToggles(
  contents: Content[],
  updatedContents: Content[],
  targetContentIdsInOrder: ContentId[],
): Content[] {
  const updatedContentById = new Map(updatedContents.map((content) => [content.id, content]));
  const orderedUpdatedContents = targetContentIdsInOrder
    .map((contentId) => updatedContentById.get(contentId))
    .filter((content): content is Content => Boolean(content));

  let nextContents = contents;

  for (const updatedContent of [...orderedUpdatedContents].reverse()) {
    nextContents = repositionContentsAfterStarToggle(nextContents, updatedContent);
  }

  return nextContents;
}
