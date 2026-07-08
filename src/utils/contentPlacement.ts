import { Content, ContentId } from "../types";
import { compareContentStarGroup, compareContentPosition } from "./contentReorder";

function sortByPositionAndId(contents: Content[]): Content[] {
  return [...contents].sort((a, b) => a.position - b.position || a.id - b.id);
}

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

  const changes: { id: ContentId; position: number }[] = [];
  const updated = libraryContents.map((c) => {
    const nextPos = positionMap.get(c.id);
    if (nextPos != null && nextPos !== c.position) {
      changes.push({ id: c.id, position: nextPos });
      return { ...c, position: nextPos };
    }
    return c;
  });

  return { updated, changes };
}
