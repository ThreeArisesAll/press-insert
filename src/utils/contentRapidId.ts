import type { Content } from "../types";

export type ContentTokenIndex = ReadonlyMap<string, Content>;

export function getContentRapidId(content: Pick<Content, "id" | "rapid_id">): number {
  return content.rapid_id ?? content.id;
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
