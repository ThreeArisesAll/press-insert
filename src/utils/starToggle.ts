import type { Content } from "../types";
import { repositionContentsAfterStarToggle } from "./contentPlacement";

export function resolveStarToggleTargetContentIds(
  contentId: number,
  orderedSelectedContentIds: number[]
): number[] {
  if (orderedSelectedContentIds.includes(contentId)) {
    return [...orderedSelectedContentIds];
  }

  return [contentId];
}

export function getStarToggleActionLabel(targetContents: Content[]): string {
  if (targetContents.length === 0) {
    return "Star";
  }

  if (targetContents.length === 1) {
    return targetContents[0].is_starred ? "Unstar" : "Star";
  }

  const allStarred = targetContents.every((content) => content.is_starred);
  if (allStarred) {
    return "Unstar";
  }

  const allUnstarred = targetContents.every((content) => !content.is_starred);
  if (allUnstarred) {
    return "Star";
  }

  return "Toggle Star Status";
}

export function repositionContentsAfterStarToggles(
  contents: Content[],
  updatedContents: Content[],
  targetContentIdsInOrder: number[]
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
