/**
 * Text truncation utilities
 *
 * Provides consistent text truncation across the application.
 */

import type { Content } from "../types";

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
export function truncateAtBoundary(
  text: string,
  maxLength: number,
  atWordBoundary: boolean
): string {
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

/**
 * Get content preview text for a Content item
 */
export function getContentPreview(content: Content, maxLength: number): string {
  if (content.content_type === "text") {
    return truncateText(content.text_value || "", maxLength);
  }
  if (content.content_type === "video") {
    return "[Video]";
  }
  if (content.content_type === "audio") {
    return "[Audio]";
  }
  return "[Image]";
}
