import type { Content } from "../types";
import type { SearchResultsSortMode } from "./contentSearch";
import { repositionContentsAfterStarToggle } from "./contentPlacement";

export function resolveStarToggleTargetContentIds(
  contentId: number,
  orderedSelectedContentIds: number[],
): number[] {
  if (orderedSelectedContentIds.includes(contentId)) {
    return [...orderedSelectedContentIds];
  }

  return [contentId];
}

export function orderStarToggleTargetContentIds(
  targetContentIds: number[],
  orderedVisibleContentIds: number[],
): number[] {
  if (targetContentIds.length <= 1) {
    return [...targetContentIds];
  }

  const targetIdSet = new Set(targetContentIds);
  const orderedTargetContentIds = orderedVisibleContentIds.filter((contentId) =>
    targetIdSet.has(contentId),
  );

  if (orderedTargetContentIds.length === targetContentIds.length) {
    return orderedTargetContentIds;
  }

  const orderedTargetIdSet = new Set(orderedTargetContentIds);
  const missingTargetContentIds = targetContentIds.filter(
    (contentId) => !orderedTargetIdSet.has(contentId),
  );

  return [...orderedTargetContentIds, ...missingTargetContentIds];
}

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

export function getStarToggleActionLabel(
  targetContents: Content[],
  t?: (key: string) => string,
): string {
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

export function repositionContentsAfterStarToggles(
  contents: Content[],
  updatedContents: Content[],
  targetContentIdsInOrder: number[],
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
