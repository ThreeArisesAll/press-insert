import { MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../constants/limits";

interface TagResult {
  tag: string;
  valid: boolean;
}

export function normalizeTag(raw: string): TagResult {
  const trimmed = raw.trim().replace(/^#+/, "").toLowerCase();
  const valid = trimmed.length <= MAX_TAG_LENGTH;
  return { tag: valid ? trimmed : trimmed.slice(0, MAX_TAG_LENGTH), valid };
}

export interface NormalizeTagsResult {
  tags: string[];
  hasInvalidTag: boolean;
}

export function normalizeTags(rawTags: string[]): NormalizeTagsResult {
  const seen = new Set<string>();
  const normalized: string[] = [];
  let hasInvalidTag = false;

  for (const rawTag of rawTags) {
    const { tag, valid } = normalizeTag(rawTag);
    if (!tag) {
      continue;
    }
    if (seen.has(tag)) {
      continue;
    }
    if (!valid) {
      hasInvalidTag = true;
      continue;
    }
    if (normalized.length >= MAX_TAGS_PER_CONTENT) {
      break;
    }
    seen.add(tag);
    normalized.push(tag);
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
