import { MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../constants/limits";

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, "").toLowerCase();
}

export interface NormalizeTagsResult {
  tags: string[];
  hasInvalidTag: boolean;
}

export function normalizeTags(rawTags: string[]): NormalizeTagsResult {
  const seen = new Set<string>();
  const normalized: string[] = [];
  let hasInvalidTag = false;
  let totalPieces = 0;

  for (const rawTag of rawTags) {
    const tag = normalizeTag(rawTag);
    if (!tag) continue;
    totalPieces++;
    if (seen.has(tag)) continue;
    if (tag.length > MAX_TAG_LENGTH) {
      hasInvalidTag = true;
      continue;
    }
    if (normalized.length >= MAX_TAGS_PER_CONTENT) {
      hasInvalidTag = true;
      break;
    }
    seen.add(tag);
    normalized.push(tag);
  }

  if (totalPieces > MAX_TAGS_PER_CONTENT) {
    hasInvalidTag = true;
  }

  return { tags: normalized, hasInvalidTag };
}

export function parseTagsInput(input: string): NormalizeTagsResult {
  const pieces = input
    .split(/[,\n;，]+/g)
    .map((piece) => piece.trim())
    .filter(Boolean);
  return normalizeTags(pieces);
}

export function formatTagsInput(tags?: string[]): string {
  return (tags ?? []).join(", ");
}
