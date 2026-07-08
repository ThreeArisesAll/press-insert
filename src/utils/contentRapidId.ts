import type { Content } from "../types";

export type ContentRapidIdIndex = ReadonlyMap<number, Content>;

export type ContentTokenIndex = ReadonlyMap<string, Content>;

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

export function findContentByRapidIdIndexed(index: ContentRapidIdIndex, rapidId: number): Content | null {
  // ponytail: fallback to linear search removed — index is always built from the same contents array
  return index.get(rapidId) ?? null;
}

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

export function findContentByToken(index: ContentTokenIndex, token: string): Content | null {
  return index.get(token.toLowerCase()) ?? null;
}
