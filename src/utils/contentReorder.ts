import type { Content, ContentId } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { getPreviewCategory, getFileExtension } from "./filePreview";
import type { PreviewCategory } from "./filePreview";

export type SortMode = "manual" | "content-type" | "rapid-id" | "note" | "rapid-alias";
export type SortDirection = "asc" | "desc";

const MEDIA_CATEGORY_ORDER: Record<PreviewCategory, number> = { image: 0, video: 1, audio: 2, generic: 3 };

// ponytail: reuses getPreviewCategory from filePreview.ts — single source of truth
// for media classification. text(0) < url(1) < image(2) < video(3) < audio(4) < generic(5).
function contentSortPriority(content: Content): number {
  switch (content.content_type) {
    case CONTENT_TYPE.TEXT:
      return 0;
    case CONTENT_TYPE.URL:
      return 1;
    case CONTENT_TYPE.FILE:
      return 2 + (MEDIA_CATEGORY_ORDER[getPreviewCategory(content.file_path ?? "")] ?? 3);
    default:
      return 99;
  }
}

export const compareContentStarGroup = (a: Content, b: Content): number => {
  if (a.is_starred && !b.is_starred) return -1;
  if (!a.is_starred && b.is_starred) return 1;
  return 0;
};

export const compareContentPosition = (a: Content, b: Content): number => {
  return a.position - b.position || a.id - b.id;
};

export const compareContentType = (a: Content, b: Content): number => contentSortPriority(a) - contentSortPriority(b);

export const compareContentFileExtension = (a: Content, b: Content): number => {
  const extA = getFileExtension(a.file_path ?? "");
  const extB = getFileExtension(b.file_path ?? "");
  return (
    extA < extB ? -1
    : extA > extB ? 1
    : 0
  );
};

// ponytail: rapid_id is DB-enforced globally unique (UNIQUE INDEX) and NOT NULL,
// so equal-rapid_id tiebreak is impossible. Infinity fallback covers the optional
// TS type edge (frontend-only state); both-null yields NaN sort (acceptable —
// can't occur with real DB data).
export const compareContentRapidId = (a: Content, b: Content): number => {
  return (a.rapid_id ?? Infinity) - (b.rapid_id ?? Infinity);
};

const contentSortTextCollator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
  ignorePunctuation: true,
});
// Sort by note_text only. Asc: has-note group first (alphabetical by note, rapid_id tiebreak),
// no-note group after (rapid_id). Desc flips both partition and ordering via dir multiplier.
export const compareContentNote = (a: Content, b: Content): number => {
  const aNote = a.note_text;
  const bNote = b.note_text;

  if (aNote && bNote) {
    return contentSortTextCollator.compare(aNote, bNote) || compareContentRapidId(a, b);
  }
  if (aNote) return -1;
  if (bNote) return 1;
  return compareContentRapidId(a, b);
};

// Sort by rapid_alias only. Same partition pattern as compareContentNote:
// Asc: has-alias group first (alphabetical, rapid_id tiebreak), no-alias group after (rapid_id).
// Desc flips both partition and ordering via dir multiplier.
export const compareContentRapidAlias = (a: Content, b: Content): number => {
  const aAlias = a.rapid_alias;
  const bAlias = b.rapid_alias;

  if (aAlias && bAlias) {
    return contentSortTextCollator.compare(aAlias, bAlias) || compareContentRapidId(a, b);
  }
  if (aAlias) return -1;
  if (bAlias) return 1;
  return compareContentRapidId(a, b);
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
        return (compareContentType(a, b) || compareContentFileExtension(a, b) || compareContentRapidId(a, b)) * dir;
      case "rapid-id":
        return compareContentRapidId(a, b) * dir;
      case "note":
        return compareContentNote(a, b) * dir;
      case "rapid-alias":
        return compareContentRapidAlias(a, b) * dir;
      default:
        return compareContentPosition(a, b);
    }
  });
};

export const resolveSwapSourceStarred = (
  swapSourceContentIds: ContentId[],
  contentById: Map<ContentId, Content>,
): boolean | null => {
  const sourceItems = swapSourceContentIds.map((id) => contentById.get(id)).filter((c): c is Content => Boolean(c));
  if (sourceItems.length === 0) return null;
  if (sourceItems.every((c) => c.is_starred)) return true;
  if (sourceItems.every((c) => !c.is_starred)) return false;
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
