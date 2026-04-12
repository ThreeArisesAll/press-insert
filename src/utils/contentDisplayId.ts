import type { Content } from '../types';

/**
 * Returns the user-visible content ID.
 * Falls back to internal ID for backward compatibility with old data.
 */
export function getContentDisplayId(
  content: Pick<Content, 'id' | 'display_id'>
): number {
  return content.display_id ?? content.id;
}

/**
 * Finds content by user-visible ID in a specific list.
 */
export function findContentByDisplayId(
  contents: Content[],
  displayId: number
): Content | null {
  return contents.find((content) => getContentDisplayId(content) === displayId) ?? null;
}
