export function normalizeTag(raw: string): string {
  const trimmed = raw.trim().replace(/^#+/, '').toLowerCase();
  return trimmed;
}

export function normalizeTags(rawTags: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const rawTag of rawTags) {
    const tag = normalizeTag(rawTag);
    if (!tag) {
      continue;
    }
    if (seen.has(tag)) {
      continue;
    }
    seen.add(tag);
    normalized.push(tag);
  }

  return normalized;
}

export function parseTagsInput(input: string): string[] {
  const pieces = input
    .split(/[,\n;，]+/g)
    .map((piece) => piece.trim())
    .filter(Boolean);
  return normalizeTags(pieces);
}

export function formatTagsInput(tags?: string[]): string {
  return (tags ?? []).join(', ');
}
