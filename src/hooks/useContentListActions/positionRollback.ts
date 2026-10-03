import type { Content } from "../../types";

export function rollbackOptimisticPositions(
  currentContents: Content[],
  previousContents: Content[],
  optimisticContents: Content[],
): Content[] {
  const previousById = new Map(previousContents.map((content) => [content.id, content]));
  const optimisticById = new Map(optimisticContents.map((content) => [content.id, content]));

  return currentContents.map((content) => {
    const previous = previousById.get(content.id);
    const optimistic = optimisticById.get(content.id);
    if (
      !previous ||
      !optimistic ||
      previous.position === optimistic.position ||
      previous.library_id !== optimistic.library_id ||
      content.library_id !== optimistic.library_id ||
      content.position !== optimistic.position
    ) {
      return content;
    }

    return { ...content, position: previous.position };
  });
}
