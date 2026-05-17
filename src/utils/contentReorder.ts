import type { Content } from "../types";

// ============================================================
// Sort Mode
// ============================================================

export type SortMode = "manual" | "content-type" | "rapid-id" | "content";
export type SortDirection = "asc" | "desc";

const CONTENT_TYPE_ORDER: Record<string, number> = {
  text: 0,
  image: 1,
  video: 2,
  audio: 3,
};

// ============================================================
// Star Group
// ============================================================

export interface StarGroupBounds {
  start: number;
  end: number;
}

export interface StarGroupReorderEvaluation {
  activeContent: Content;
  activeIndex: number;
  destinationIndex: number;
  blocked: boolean;
  starGroupBounds: StarGroupBounds;
  boundaryInsertionIndex: number;
  constrainedDestinationIndex: number;
}

export interface SameLibraryReorderSelection {
  draggedContentIds: number[];
  isMultiDragBlock: boolean;
}

export interface SameLibraryReorderResolution extends SameLibraryReorderSelection {
  blocked: boolean;
  projectedInsertionIndex: number;
  updatedContents: Content[];
}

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

  // Tier 1: items with note_text come before those without
  if (aHasNote && !bHasNote) return -1;
  if (!aHasNote && bHasNote) return 1;

  // Both have note_text: sort by note_text
  if (aHasNote && bHasNote) {
    return (
      contentSortTextCollator.compare(a.note_text!, b.note_text!) || compareContentPosition(a, b)
    );
  }

  // Tier 2: neither has note_text, text type before non-text type
  const aIsText = a.content_type === "text";
  const bIsText = b.content_type === "text";
  if (aIsText && !bIsText) return -1;
  if (!aIsText && bIsText) return 1;

  // Both are text type: sort by text_value
  if (aIsText && bIsText) {
    return (
      contentSortTextCollator.compare(a.text_value ?? "", b.text_value ?? "") ||
      compareContentPosition(a, b)
    );
  }

  // Tier 3: both are non-text without note_text: stable fallback
  return compareContentPosition(a, b);
};

/**
 * Sort contents according to the given sort mode.
 * All modes place starred items before non-starred items.
 */
export const sortContentsForDisplay = (
  contents: Content[],
  sortMode: SortMode = "manual",
  direction: SortDirection = "asc",
): Content[] => {
  // Manual mode: starred first, then by position, then by id
  if (sortMode === "manual") {
    return [...contents].sort(
      (a, b) => compareContentStarGroup(a, b) || compareContentPosition(a, b),
    );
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

export const resolveDestinationIndexFromInsertion = (
  insertionIndex: number,
  activeIndex: number,
  itemCount: number,
): number => {
  const clampedInsertionIndex = Math.max(0, Math.min(insertionIndex, itemCount));
  const rawDestinationIndex =
    clampedInsertionIndex > activeIndex ? clampedInsertionIndex - 1 : clampedInsertionIndex;
  return Math.max(0, Math.min(rawDestinationIndex, Math.max(0, itemCount - 1)));
};

export const getStarGroupBounds = (
  libraryContents: Content[],
  isStarred: boolean,
): StarGroupBounds | null => {
  const start = libraryContents.findIndex((content) => content.is_starred === isStarred);
  if (start === -1) {
    return null;
  }

  let end = start;
  for (let index = start + 1; index < libraryContents.length; index += 1) {
    if (libraryContents[index]?.is_starred !== isStarred) {
      break;
    }
    end = index;
  }

  return { start, end };
};

export const evaluateStarGroupReorder = (
  libraryContents: Content[],
  activeIndex: number,
  destinationIndex: number,
): StarGroupReorderEvaluation | null => {
  const activeContent = libraryContents[activeIndex];
  if (!activeContent) {
    return null;
  }

  const starGroupBounds = getStarGroupBounds(libraryContents, activeContent.is_starred);
  if (!starGroupBounds) {
    return null;
  }

  const blocked =
    destinationIndex < starGroupBounds.start || destinationIndex > starGroupBounds.end;
  const boundaryInsertionIndex = Math.max(
    0,
    Math.min(
      activeContent.is_starred ? starGroupBounds.end + 1 : starGroupBounds.start,
      libraryContents.length,
    ),
  );
  const constrainedDestinationIndex = Math.max(
    starGroupBounds.start,
    Math.min(destinationIndex, starGroupBounds.end),
  );

  return {
    activeContent,
    activeIndex,
    destinationIndex,
    blocked,
    starGroupBounds,
    boundaryInsertionIndex,
    constrainedDestinationIndex,
  };
};

/**
 * Resolve which content IDs should participate in a same-library drag reorder.
 *
 * Reorder uses current visual list order instead of click order. To preserve the
 * existing starred/non-starred partition, block reorder is only enabled when the
 * selected items in the source library all belong to the same star group as the
 * dragged anchor item. Mixed-group selections fall back to single-item reorder.
 */
export const resolveSameLibraryReorderSelection = (
  libraryContents: Content[],
  activeContentId: number,
  orderedSelectedContentIds: number[],
): SameLibraryReorderSelection | null => {
  const activeContent = libraryContents.find((content) => content.id === activeContentId);
  if (!activeContent) {
    return null;
  }

  if (!orderedSelectedContentIds.includes(activeContentId)) {
    return {
      draggedContentIds: [activeContentId],
      isMultiDragBlock: false,
    };
  }

  const selectedIdSet = new Set(orderedSelectedContentIds);
  const visualSelection = libraryContents.filter((content) => selectedIdSet.has(content.id));
  if (visualSelection.length <= 1) {
    return {
      draggedContentIds: [activeContentId],
      isMultiDragBlock: false,
    };
  }

  const allMatchActiveStarState = visualSelection.every(
    (content) => content.is_starred === activeContent.is_starred,
  );
  if (!allMatchActiveStarState) {
    return {
      draggedContentIds: [activeContentId],
      isMultiDragBlock: false,
    };
  }

  return {
    draggedContentIds: visualSelection.map((content) => content.id),
    isMultiDragBlock: true,
  };
};

const moveContentBlock = (
  libraryContents: Content[],
  draggedContentIds: number[],
  insertionIndex: number,
): Content[] => {
  const draggedIdSet = new Set(draggedContentIds);
  const draggedContents = libraryContents.filter((content) => draggedIdSet.has(content.id));
  const remainingContents = libraryContents.filter((content) => !draggedIdSet.has(content.id));
  const removedBeforeInsertion = libraryContents
    .slice(0, insertionIndex)
    .filter((content) => draggedIdSet.has(content.id)).length;
  const adjustedInsertionIndex = Math.max(
    0,
    Math.min(insertionIndex - removedBeforeInsertion, remainingContents.length),
  );

  return [
    ...remainingContents.slice(0, adjustedInsertionIndex),
    ...draggedContents,
    ...remainingContents.slice(adjustedInsertionIndex),
  ];
};

/**
 * Resolve the final reordered contents for a same-library drop using a block-aware
 * insertion model. The returned contents always keep starred and non-starred
 * sections separated.
 */
export const resolveSameLibraryReorder = (
  libraryContents: Content[],
  activeContentId: number,
  orderedSelectedContentIds: number[],
  insertionIndex: number,
): SameLibraryReorderResolution | null => {
  const selection = resolveSameLibraryReorderSelection(
    libraryContents,
    activeContentId,
    orderedSelectedContentIds,
  );
  if (!selection) {
    return null;
  }

  const activeContent = libraryContents.find((content) => content.id === activeContentId);
  if (!activeContent) {
    return null;
  }

  const starGroupBounds = getStarGroupBounds(libraryContents, activeContent.is_starred);
  if (!starGroupBounds) {
    return null;
  }

  const minInsertionIndex = starGroupBounds.start;
  const maxInsertionIndex = starGroupBounds.end + 1;
  const projectedInsertionIndex = Math.max(
    minInsertionIndex,
    Math.min(insertionIndex, maxInsertionIndex),
  );
  const blocked = projectedInsertionIndex !== insertionIndex;
  const movedContents = moveContentBlock(
    libraryContents,
    selection.draggedContentIds,
    projectedInsertionIndex,
  );

  return {
    ...selection,
    blocked,
    projectedInsertionIndex,
    updatedContents: movedContents.map((content, index) => ({
      ...content,
      position: index,
    })),
  };
};
