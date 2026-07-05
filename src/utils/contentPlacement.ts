/**
 * Content placement utilities for star-toggle repositioning and insertion.
 */

import { Content } from "../types";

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
