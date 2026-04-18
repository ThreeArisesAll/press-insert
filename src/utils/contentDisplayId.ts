import type { Content } from "../types";

export type ContentDisplayIdIndex = ReadonlyMap<number, Content>;

/**
 * Returns the user-visible content ID.
 * Falls back to internal ID for backward compatibility with old data.
 */
export function getContentDisplayId(content: Pick<Content, "id" | "display_id">): number {
  return content.display_id ?? content.id;
}

export function buildContentDisplayIdIndex(contents: Content[]): ContentDisplayIdIndex {
  const index = new Map<number, Content>();

  for (const content of contents) {
    index.set(getContentDisplayId(content), content);
  }

  return index;
}

/**
 * Finds content by user-visible ID in a specific list.
 */
export function findContentByDisplayId(contents: Content[], displayId: number): Content | null {
  return contents.find((content) => getContentDisplayId(content) === displayId) ?? null;
}

export function findContentByDisplayIdIndexed(
  index: ContentDisplayIdIndex,
  contents: Content[],
  displayId: number
): Content | null {
  return index.get(displayId) ?? findContentByDisplayId(contents, displayId);
}
