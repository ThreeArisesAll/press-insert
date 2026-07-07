/**
 * Content placement utilities for star-toggle repositioning and insertion.
 */

import { Content, ContentId } from "../types";
import { compareContentStarGroup, compareContentPosition } from "./contentReorder";

function sortByPositionAndId(contents: Content[]): Content[] {
  return [...contents].sort((a, b) => a.position - b.position || a.id - b.id);
}

/**
 * Repositions a content item after a star toggle so it becomes the newest item
 * at the top of its destination group while keeping other items in their
 * existing manual order.
 */
export function repositionContentsAfterStarToggle(contents: Content[], updatedContent: Content): Content[] {
  const remainingContents = contents.filter((content) => content.id !== updatedContent.id);
  const targetLibraryContents = remainingContents.filter((content) => content.library_id === updatedContent.library_id);
  const starredContents = sortByPositionAndId(targetLibraryContents.filter((content) => content.is_starred));
  const unstarredContents = sortByPositionAndId(targetLibraryContents.filter((content) => !content.is_starred));

  const reorderedLibraryContents = (
    updatedContent.is_starred ?
      [updatedContent, ...starredContents, ...unstarredContents]
    : [...starredContents, updatedContent, ...unstarredContents]).map((content, index) => ({
    ...content,
    position: index,
  }));

  return [
    ...remainingContents.filter((content) => content.library_id !== updatedContent.library_id),
    ...reorderedLibraryContents,
  ];
}

/**
 * Inserts a new content item while shifting existing positions to preserve
 * backend ordering semantics (`position >= new.position` in the same library).
 *
 * This mirrors the database insertion behavior used by `create_content`.
 */
export function insertContentWithPositionShift(contents: Content[], newContent: Content): Content[] {
  const contentsWithoutNew = contents.filter((content) => content.id !== newContent.id);

  const shiftedContents = contentsWithoutNew.map((content) => {
    if (content.library_id !== newContent.library_id) {
      return content;
    }
    if (content.position < newContent.position) {
      return content;
    }
    return { ...content, position: content.position + 1 };
  });

  return [...shiftedContents, newContent];
}

/**
 * Reposition contents so each copy is placed immediately after its source,
 * mirroring the swap position-rebuild pattern.
 *
 * Copies are removed from the list, remaining items are sorted by
 * (star-group, position, id), then each copy is re-inserted right after its
 * source. All positions are re-indexed from 0.
 *
 * @param libraryContents - All contents in a single library (including copies).
 * @param copyBySourceId - Map from source content ID to its duplicate's ID.
 * @returns Updated contents with new positions, and the set of changed positions.
 */
export function repositionAfterDuplicate(
  libraryContents: Content[],
  copyBySourceId: Map<ContentId, ContentId>,
): { updated: Content[]; changes: { id: ContentId; position: number }[] } {
  const copyIds = new Set(copyBySourceId.values());
  const nonCopyItems = libraryContents
    .filter((c) => !copyIds.has(c.id))
    .sort((a, b) => compareContentStarGroup(a, b) || compareContentPosition(a, b));

  const positionMap = new Map<ContentId, number>();
  let pos = 0;
  for (const item of nonCopyItems) {
    positionMap.set(item.id, pos++);
    const copyId = copyBySourceId.get(item.id);
    if (copyId) {
      positionMap.set(copyId, pos++);
    }
  }
  // Safety: copies whose source wasn't found (shouldn't happen) go to the end
  for (const copyId of copyIds) {
    if (!positionMap.has(copyId)) {
      positionMap.set(copyId, pos++);
    }
  }

  const originalById = new Map(libraryContents.map((c) => [c.id, c]));
  const updated = libraryContents.map((c) => {
    const nextPos = positionMap.get(c.id);
    return nextPos != null && nextPos !== c.position ? { ...c, position: nextPos } : c;
  });

  const changes: { id: ContentId; position: number }[] = [];
  for (const [id, position] of positionMap) {
    const original = originalById.get(id);
    if (!original || original.position !== position) {
      changes.push({ id, position });
    }
  }

  return { updated, changes };
}
