import type { Content } from "../types";

export type ContentRapidIdIndex = ReadonlyMap<number, Content>;

/**
 * Returns the user-visible content ID.
 * Falls back to internal ID for backward compatibility with old data.
 */
export function getContentRapidId(content: Pick<Content, "id" | "rapid_id">): number {
  return content.rapid_id ?? content.id;
}

export function buildContentRapidIdIndex(contents: Content[]): ContentRapidIdIndex {
  const index = new Map<number, Content>();

  for (const content of contents) {
    index.set(getContentRapidId(content), content);
  }

  return index;
}

/**
 * Finds content by user-visible ID in a specific list.
 */
export function findContentByRapidId(contents: Content[], rapidId: number): Content | null {
  return contents.find((content) => getContentRapidId(content) === rapidId) ?? null;
}

export function findContentByRapidIdIndexed(
  index: ContentRapidIdIndex,
  _contents: Content[],
  rapidId: number,
): Content | null {
  // ponytail: fallback to linear search removed — index is always built from the same contents array
  return index.get(rapidId) ?? null;
}
