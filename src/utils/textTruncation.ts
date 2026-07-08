export interface SmartTruncateOptions {
  maxLength?: number;
  maxLines?: number;
  atWordBoundary?: boolean;
  suffix?: string;
}

export function smartTruncate(text: string, options: SmartTruncateOptions = {}): string {
  const { maxLength = 80, maxLines = 1, atWordBoundary = true, suffix = "..." } = options;
  const normalizedText = maxLines <= 1 ? text.replace(/\s+/g, " ").trim() : text;

  const lines = normalizedText.split("\n");

  if (lines.length > maxLines) {
    const truncatedLines = lines.slice(0, maxLines);
    let result = truncatedLines.join("\n");

    if (result.length > maxLength - suffix.length) {
      return truncateAtBoundary(result, maxLength - suffix.length, atWordBoundary) + suffix;
    }

    return result + suffix;
  }

  if (normalizedText.length <= maxLength) {
    return normalizedText;
  }

  return truncateAtBoundary(normalizedText, maxLength - suffix.length, atWordBoundary) + suffix;
}

function truncateAtBoundary(text: string, maxLength: number, atWordBoundary: boolean): string {
  if (!atWordBoundary) {
    return text.slice(0, maxLength);
  }

  let truncated = text.slice(0, maxLength);
  const lastSpaceIndex = truncated.lastIndexOf(" ");
  const lastNewlineIndex = truncated.lastIndexOf("\n");
  const lastBoundaryIndex = Math.max(lastSpaceIndex, lastNewlineIndex);

  if (lastBoundaryIndex > maxLength * 0.5) {
    return text.slice(0, lastBoundaryIndex);
  }

  return truncated;
}

const NOTE_TEXT_MAX_CHARS = 16;

const NOTE_TEXT_MAX_CHARS_NON_CJK = 32;

const CJK_REGEX = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/;

function hasCJK(text: string): boolean {
  return CJK_REGEX.test(text);
}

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

  if (!hasCJK(text)) {
    if (text.length <= NOTE_TEXT_MAX_CHARS_NON_CJK) {
      return { text, truncated: false };
    }
    return { text: text.slice(0, NOTE_TEXT_MAX_CHARS_NON_CJK), truncated: true };
  }

  const cjkAtStart = CJK_REGEX.test(text[0]);
  const allSameScript = cjkAtStart && text.split("").every((ch) => CJK_REGEX.test(ch));

  if (allSameScript) {
    if (text.length <= NOTE_TEXT_MAX_CHARS) {
      return { text, truncated: false };
    }
    return { text: text.slice(0, NOTE_TEXT_MAX_CHARS), truncated: true };
  }

  const truncateIndex = findMixedTruncationIndex(text);
  if (truncateIndex === -1) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, truncateIndex), truncated: true };
}
