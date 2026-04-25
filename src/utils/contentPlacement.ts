/**
 * Content placement utilities for cross-library drag and drop.
 *
 * These utilities handle Rapid ID recalculation and position normalization when
 * content is moved between libraries, ensuring each library maintains its own
 * isolated Rapid ID space.
 */

import { Content } from "../types";
import { getContentRapidId } from "./contentRapidId";

/**
 * Calculates a new content ID based on the destination library's existing content
 * @param destinationContents - All content items in the destination library
 * @returns A new unique ID (max existing ID + 1, or 1 if empty)
 *
 * @example
 * // Library B has content with IDs [1, 2]
 * calculateNewContentId(libraryBContents) // returns 3
 *
 * // Empty library
 * calculateNewContentId([]) // returns 1
 */
export function calculateNewContentId(destinationContents: Content[]): number {
  if (destinationContents.length === 0) {
    return 1;
  }
  const maxId = Math.max(...destinationContents.map((c) => getContentRapidId(c)));
  return maxId + 1;
}

/**
 * Validates if a content ID is unique within a library
 * @param id - The ID to validate
 * @param contents - Content items in the library
 * @returns True if the ID is unique
 *
 * @example
 * isContentIdUnique(3, [{id: 1}, {id: 2}]) // returns true
 * isContentIdUnique(2, [{id: 1}, {id: 2}]) // returns false
 */
export function isContentIdUnique(id: number, contents: Content[]): boolean {
  return !contents.some((c) => getContentRapidId(c) === id);
}

/**
 * Calculates the position for content being moved to a new library
 * @param content - The content being moved
 * @param destinationContents - All content items in the destination library
 * @returns The calculated position value
 *
 * Position rules:
 * - Starred content: position 0 (top of starred section)
 * - Non-starred content: position after all starred content
 *
 * @example
 * // Destination has 2 starred items
 * // Moving non-starred content
 * calculatePosition({is_starred: false}, destinationContents) // returns 2
 */
export function calculatePosition(content: Content, destinationContents: Content[]): number {
  // Separate starred and non-starred content
  const starredContents = destinationContents.filter((c) => c.is_starred);

  if (content.is_starred) {
    // Starred content goes to top of starred section (position 0)
    return 0;
  } else {
    // Non-starred content goes to top of non-starred section
    return starredContents.length;
  }
}

/**
 * Shifts positions of contents to make room for new content
 * @param contents - The content items to shift
 * @param fromPosition - The position at which to start shifting
 * @returns New content array with shifted positions
 *
 * @example
 * // Contents at positions [0, 1, 2, 3]
 * // Insert at position 2
 * shiftPositions(contents, 2) // returns [0, 1, 3, 4]
 */
export function shiftPositions(contents: Content[], fromPosition: number): Content[] {
  return contents.map((c) => ({
    ...c,
    position: c.position >= fromPosition ? c.position + 1 : c.position,
  }));
}

/**
 * Recalculates all positions in a library after a content move
 * Ensures sequential positions within starred/non-starred sections
 * @param contents - All content items in a library
 * @returns New content array with corrected positions
 *
 * @example
 * // Contents with gaps: starred [0, 5], unstarred [10, 11]
 * normalizePositions(contents) // returns starred [0, 1], unstarred [2, 3]
 */
export function normalizePositions(contents: Content[]): Content[] {
  const starred = contents.filter((c) => c.is_starred).sort((a, b) => a.position - b.position);
  const unstarred = contents.filter((c) => !c.is_starred).sort((a, b) => a.position - b.position);

  // Renumber starred positions starting from 0
  const renumberedStarred = starred.map((c, i) => ({ ...c, position: i }));

  // Renumber non-starred positions starting from starred.length
  const renumberedUnstarred = unstarred.map((c, i) => ({
    ...c,
    position: starred.length + i,
  }));

  return [...renumberedStarred, ...renumberedUnstarred];
}

function sortByPositionAndId(contents: Content[]): Content[] {
  return [...contents].sort((a, b) => a.position - b.position || a.id - b.id);
}

/**
 * Repositions a content item after a star toggle so it becomes the newest item
 * at the top of its destination group while keeping other items in their
 * existing manual order.
 */
export function repositionContentsAfterStarToggle(
  contents: Content[],
  updatedContent: Content
): Content[] {
  const remainingContents = contents.filter((content) => content.id !== updatedContent.id);
  const targetLibraryContents = remainingContents.filter(
    (content) => content.library_id === updatedContent.library_id
  );
  const starredContents = sortByPositionAndId(
    targetLibraryContents.filter((content) => content.is_starred)
  );
  const unstarredContents = sortByPositionAndId(
    targetLibraryContents.filter((content) => !content.is_starred)
  );

  const reorderedLibraryContents = (
    updatedContent.is_starred
      ? [updatedContent, ...starredContents, ...unstarredContents]
      : [...starredContents, updatedContent, ...unstarredContents]
  ).map((content, index) => ({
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
export function insertContentWithPositionShift(
  contents: Content[],
  newContent: Content
): Content[] {
  const contentsWithoutNew = contents.filter((content) => content.id !== newContent.id);

  const shiftedContents = contentsWithoutNew.map((content) => {
    if (content.library_id !== newContent.library_id) {
      return content;
    }
    if (content.position < newContent.position) {
      return content;
    }
    return {
      ...content,
      position: content.position + 1,
    };
  });

  return [...shiftedContents, newContent];
}
