import type { Content, ContentId, LibraryId } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";

export type SortMode = "manual" | "content-type" | "rapid-id" | "content";
export type SortDirection = "asc" | "desc";

const CONTENT_TYPE_ORDER: Record<string, number> = {
  [CONTENT_TYPE.TEXT]: 0,
  [CONTENT_TYPE.URL]: 1,
  [CONTENT_TYPE.FILE]: 2,
};

export const compareContentStarGroup = (a: Content, b: Content): number => {
  if (a.is_starred && !b.is_starred) return -1;
  if (!a.is_starred && b.is_starred) return 1;
  return 0;
};

export const compareContentPosition = (a: Content, b: Content): number => {
  return a.position - b.position || a.id - b.id;
};

export const compareContentType = (a: Content, b: Content): number => {
  return (CONTENT_TYPE_ORDER[a.content_type] ?? 99) - (CONTENT_TYPE_ORDER[b.content_type] ?? 99);
};

export const compareContentRapidId = (a: Content, b: Content): number => {
  const rapidA = a.rapid_id ?? Infinity;
  const rapidB = b.rapid_id ?? Infinity;
  return rapidA - rapidB || a.id - b.id;
};

const contentSortTextCollator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
  ignorePunctuation: true,
});
export const compareContentTextValue = (a: Content, b: Content): number => {
  const aHasNote = (a.note_text ?? "").length > 0;
  const bHasNote = (b.note_text ?? "").length > 0;

  if (aHasNote && !bHasNote) return -1;
  if (!aHasNote && bHasNote) return 1;

  if (aHasNote && bHasNote) {
    return contentSortTextCollator.compare(a.note_text!, b.note_text!) || compareContentPosition(a, b);
  }

  const aIsText = a.content_type === CONTENT_TYPE.TEXT;
  const bIsText = b.content_type === CONTENT_TYPE.TEXT;
  if (aIsText && !bIsText) return -1;
  if (!aIsText && bIsText) return 1;

  if (aIsText && bIsText) {
    return contentSortTextCollator.compare(a.text_value ?? "", b.text_value ?? "") || compareContentPosition(a, b);
  }

  return compareContentPosition(a, b);
};

export const sortContentsForDisplay = (
  contents: Content[],
  sortMode: SortMode = "manual",
  direction: SortDirection = "asc",
): Content[] => {
  if (sortMode === "manual") {
    return [...contents].sort((a, b) => compareContentStarGroup(a, b) || compareContentPosition(a, b));
  }
  const dir = direction === "desc" ? -1 : 1;

  return [...contents].sort((a, b) => {
    const starGroup = compareContentStarGroup(a, b);
    if (starGroup !== 0) return starGroup;

    switch (sortMode) {
      case "content-type":
        return (compareContentType(a, b) || compareContentPosition(a, b)) * dir;
      case "rapid-id":
        return compareContentRapidId(a, b) * dir;
      case "content":
        return compareContentTextValue(a, b) * dir;
      default:
        return compareContentPosition(a, b);
    }
  });
};

export const resolveSwapSourceStarred = (
  swapSourceContentIds: ContentId[],
  contentById: Map<ContentId, Content>,
): boolean | null => {
  if (swapSourceContentIds.length === 0) return null;

  const sourceItems: Content[] = [];
  for (const id of swapSourceContentIds) {
    const content = contentById.get(id);
    if (content) sourceItems.push(content);
  }

  if (sourceItems.length === 0) return null;

  const allStarred = sourceItems.every((c) => c.is_starred);
  const allNotStarred = sourceItems.every((c) => !c.is_starred);

  if (allStarred) return true;
  if (allNotStarred) return false;
  return null;
};

export const computeSingleItemSwap = (
  sourceId: ContentId,
  targetId: ContentId,
  contents: Content[],
): { updated: Content[]; positions: { id: ContentId; position: number }[] } | null => {
  const source = contents.find((c) => c.id === sourceId);
  const target = contents.find((c) => c.id === targetId);
  if (!source || !target) return null;

  const sourcePos = source.position;
  const targetPos = target.position;

  const updated = contents.map((c) => {
    if (c.id === sourceId) return { ...c, position: targetPos };
    if (c.id === targetId) return { ...c, position: sourcePos };
    return c;
  });

  return {
    updated,
    positions: [
      { id: sourceId, position: targetPos },
      { id: targetId, position: sourcePos },
    ],
  };
};
