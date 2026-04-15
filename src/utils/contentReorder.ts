import type { Content } from '../types';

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


export const sortContentsForDisplay = (a: Content, b: Content): number => {
  if (a.is_starred && !b.is_starred) return -1;
  if (!a.is_starred && b.is_starred) return 1;
  return a.position - b.position;
};

export const resolveDestinationIndexFromInsertion = (
  insertionIndex: number,
  activeIndex: number,
  itemCount: number
): number => {
  const clampedInsertionIndex = Math.max(0, Math.min(insertionIndex, itemCount));
  const rawDestinationIndex = clampedInsertionIndex > activeIndex
    ? clampedInsertionIndex - 1
    : clampedInsertionIndex;
  return Math.max(0, Math.min(rawDestinationIndex, Math.max(0, itemCount - 1)));
};

export const getStarGroupBounds = (
  libraryContents: Content[],
  isStarred: boolean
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
  destinationIndex: number
): StarGroupReorderEvaluation | null => {
  const activeContent = libraryContents[activeIndex];
  if (!activeContent) {
    return null;
  }

  const starGroupBounds = getStarGroupBounds(libraryContents, activeContent.is_starred);
  if (!starGroupBounds) {
    return null;
  }

  const blocked = (
    destinationIndex < starGroupBounds.start
    || destinationIndex > starGroupBounds.end
  );
  const boundaryInsertionIndex = Math.max(
    0,
    Math.min(
      activeContent.is_starred ? starGroupBounds.end + 1 : starGroupBounds.start,
      libraryContents.length
    )
  );
  const constrainedDestinationIndex = Math.max(
    starGroupBounds.start,
    Math.min(destinationIndex, starGroupBounds.end)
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
