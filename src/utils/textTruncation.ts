/**
 * Text truncation utilities
 *
 * Provides consistent text truncation across the application.
 */

import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";

/**
 * Simple text truncation with ellipsis
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.slice(0, maxLength) + "...";
}

/**
 * Options for smartTruncate
 */
export interface SmartTruncateOptions {
  /** Maximum character length */
  maxLength?: number;
  /** Maximum number of lines (default: 1) */
  maxLines?: number;
  /** Whether to truncate at word boundaries */
  atWordBoundary?: boolean;
  /** Truncation suffix */
  suffix?: string;
}

/**
 * Smart truncate text at word boundaries with multi-line support
 */
export function smartTruncate(text: string, options: SmartTruncateOptions = {}): string {
  const { maxLength = 80, maxLines = 1, atWordBoundary = true, suffix = "..." } = options;
  const normalizedText = maxLines <= 1 ? text.replace(/\s+/g, " ").trim() : text;

  // Split by lines and handle multi-line content before length checks.
  // This keeps explicit line breaks meaningful even when the total character
  // count is still short.
  const lines = normalizedText.split("\n");

  // If more lines than maxLines, truncate at line boundary
  if (lines.length > maxLines) {
    const truncatedLines = lines.slice(0, maxLines);
    let result = truncatedLines.join("\n");

    // Ensure total length is within maxLength
    if (result.length > maxLength - suffix.length) {
      return truncateAtBoundary(result, maxLength - suffix.length, atWordBoundary) + suffix;
    }

    return result + suffix;
  }

  // Early return if text is short enough and within line limit
  if (normalizedText.length <= maxLength) {
    return normalizedText;
  }

  // Single line or within line limit, truncate by length
  return truncateAtBoundary(normalizedText, maxLength - suffix.length, atWordBoundary) + suffix;
}

/**
 * Truncate text at a boundary (character or word)
 */
export function truncateAtBoundary(text: string, maxLength: number, atWordBoundary: boolean): string {
  if (!atWordBoundary) {
    return text.slice(0, maxLength);
  }

  // Find the last word boundary before maxLength
  let truncated = text.slice(0, maxLength);
  const lastSpaceIndex = truncated.lastIndexOf(" ");
  const lastNewlineIndex = truncated.lastIndexOf("\n");
  const lastBoundaryIndex = Math.max(lastSpaceIndex, lastNewlineIndex);

  // Only truncate at boundary if it's not too far back (at least 50% of maxLength)
  if (lastBoundaryIndex > maxLength * 0.5) {
    return text.slice(0, lastBoundaryIndex);
  }

  return truncated;
}

/** Maximum number of CJK characters for note text display */
const NOTE_TEXT_MAX_CHARS = 16;

/** Maximum number of non-CJK characters for note text display */
const NOTE_TEXT_MAX_CHARS_NON_CJK = 32;

/** Regex to detect CJK (Chinese, Japanese, Korean) characters */
const CJK_REGEX = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/;

/**
 * Check if text contains CJK (Chinese, Japanese, Korean) characters
 */
function hasCJK(text: string): boolean {
  return CJK_REGEX.test(text);
}

/**
 * Find the truncation index for mixed CJK + non-CJK text.
 *
 * Counts CJK and non-CJK characters separately, stopping when
 * either limit is reached (CJK: 16, non-CJK: 32).
 */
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

/**
 * Truncate note text for the Text Note label display.
 *
 * Rules:
 * - Pure CJK text: max 16 characters
 * - Pure non-CJK text: max 32 characters
 * - Mixed CJK/non-CJK: count each script type separately;
 *   stop when either limit is reached (CJK: 16, non-CJK: 32).
 *
 * Returns both the truncated text and whether it was truncated (for fade-out).
 */
export function truncateNoteText(text: string): { text: string; truncated: boolean } {
  if (!text) {
    return { text: "", truncated: false };
  }

  // Pure non-CJK path (fast path)
  if (!hasCJK(text)) {
    if (text.length <= NOTE_TEXT_MAX_CHARS_NON_CJK) {
      return { text, truncated: false };
    }
    return { text: text.slice(0, NOTE_TEXT_MAX_CHARS_NON_CJK), truncated: true };
  }

  // Pure CJK path (fast path)
  const cjkAtStart = CJK_REGEX.test(text[0]);
  const allSameScript = cjkAtStart && text.split("").every((ch) => CJK_REGEX.test(ch));

  if (allSameScript) {
    if (text.length <= NOTE_TEXT_MAX_CHARS) {
      return { text, truncated: false };
    }
    return { text: text.slice(0, NOTE_TEXT_MAX_CHARS), truncated: true };
  }

  // Mixed CJK + non-CJK: count per script type
  const truncateIndex = findMixedTruncationIndex(text);
  if (truncateIndex === -1) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, truncateIndex), truncated: true };
}

/** Maximum character length for library name smart truncation */
export const LIBRARY_NAME_TRUNCATION_LENGTH = 32;

/**
 * Smart truncate a library name for display.
 *
 * Uses word-boundary-aware truncation so library names break at natural
 * boundaries rather than mid-word.
 */
export function truncateLibraryName(name: string): string {
  return smartTruncate(name, { maxLength: LIBRARY_NAME_TRUNCATION_LENGTH, atWordBoundary: true });
}

/**
 * Get content preview text for a Content item
 */
export function getContentPreview(content: Content, maxLength: number): string {
  if (content.content_type === CONTENT_TYPE.TEXT) {
    return truncateText(content.text_value || "", maxLength);
  }
  if (content.content_type === CONTENT_TYPE.VIDEO) {
    return "[Video]";
  }
  if (content.content_type === CONTENT_TYPE.AUDIO) {
    return "[Audio]";
  }
  if (content.content_type === CONTENT_TYPE.URL) {
    return truncateText(content.url_value || "", maxLength);
  }
  return "[Image]";
}
