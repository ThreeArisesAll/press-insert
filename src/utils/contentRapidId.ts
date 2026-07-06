import type { Content } from "../types";

export type ContentRapidIdIndex = ReadonlyMap<number, Content>;

/**
 * Token index mapping both Rapid ID (as string) and Rapid Alias (lowercased)
 * to Content. Used by Quick Insert for token-based lookup.
 */
export type ContentTokenIndex = ReadonlyMap<string, Content>;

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
 * Finds content by user-visible ID using a pre-built index.
 */
export function findContentByRapidIdIndexed(index: ContentRapidIdIndex, rapidId: number): Content | null {
  // ponytail: fallback to linear search removed — index is always built from the same contents array
  return index.get(rapidId) ?? null;
}

/**
 * Build a token index that maps both Rapid ID (as string) and Rapid Alias
 * (lowercased) to Content. Numeric keys and alias keys never collide because
 * aliases must contain at least one letter.
 */
export function buildContentTokenIndex(contents: Content[]): ContentTokenIndex {
  const index = new Map<string, Content>();

  for (const content of contents) {
    index.set(String(getContentRapidId(content)), content);
    if (content.rapid_alias) {
      index.set(content.rapid_alias.toLowerCase(), content);
    }
  }

  return index;
}

/**
 * Find content by a Rapid token string (either a numeric ID string or an alias).
 * Lookup is case-insensitive — the index stores lowercased alias keys.
 */
export function findContentByToken(index: ContentTokenIndex, token: string): Content | null {
  return index.get(token.toLowerCase()) ?? null;
}
