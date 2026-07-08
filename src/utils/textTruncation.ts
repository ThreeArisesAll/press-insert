export interface SmartTruncateOptions {
  maxLength?: number;
  maxLines?: number;
}

const SUFFIX = "...";

export function smartTruncate(text: string, options: SmartTruncateOptions = {}): string {
  const { maxLength = 80, maxLines = 1 } = options;
  const normalizedText = maxLines <= 1 ? text.replace(/\s+/g, " ").trim() : text;

  const lines = normalizedText.split("\n");

  if (lines.length > maxLines) {
    const result = lines.slice(0, maxLines).join("\n");
    if (result.length > maxLength - SUFFIX.length) {
      return truncateAtBoundary(result, maxLength - SUFFIX.length) + SUFFIX;
    }
    return result + SUFFIX;
  }

  if (normalizedText.length <= maxLength) {
    return normalizedText;
  }

  return truncateAtBoundary(normalizedText, maxLength - SUFFIX.length) + SUFFIX;
}

function truncateAtBoundary(text: string, maxLength: number): string {
  const truncated = text.slice(0, maxLength);
  const lastBoundaryIndex = Math.max(truncated.lastIndexOf(" "), truncated.lastIndexOf("\n"));
  if (lastBoundaryIndex > maxLength * 0.5) {
    return text.slice(0, lastBoundaryIndex);
  }
  return truncated;
}

const NOTE_TEXT_MAX_CHARS = 16;
const NOTE_TEXT_MAX_CHARS_NON_CJK = 32;
const CJK_REGEX = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/;

// ponytail: findMixedTruncationIndex handles pure-CJK, pure-non-CJK, and mixed
// correctly — the per-script counters hit the right limit in all three cases,
// so the separate hasCJK/allSameScript branches were provably redundant.
function findMixedTruncationIndex(text: string): number {
  let cjkCount = 0;
  let nonCjkCount = 0;

  for (let i = 0; i < text.length; i++) {
    if (CJK_REGEX.test(text[i])) {
      cjkCount++;
    } else {
      nonCjkCount++;
    }

    if (cjkCount > NOTE_TEXT_MAX_CHARS || nonCjkCount > NOTE_TEXT_MAX_CHARS_NON_CJK) {
      return i;
    }
  }

  return -1;
}

export function truncateNoteText(text: string): { text: string; truncated: boolean } {
  if (!text) {
    return { text: "", truncated: false };
  }

  const truncateIndex = findMixedTruncationIndex(text);
  if (truncateIndex === -1) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, truncateIndex), truncated: true };
}
