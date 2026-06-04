/**
 * Content Type Utilities
 *
 * Helper functions for working with content types, especially media placeholders.
 */

import type { Content } from "../types";

// ============================================================================
// Constants
// ============================================================================

/** Media type placeholders */
export const MEDIA_PLACEHOLDERS = { IMAGE: "[Image]", VIDEO: "[Video]", AUDIO: "[Audio]", URL: "[URL]" } as const;

/** Media content types */
export const MEDIA_TYPES = ["image", "video", "audio", "url"] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Get the placeholder text for a media content type
 */
export function getMediaPlaceholder(contentType: string | undefined): string {
  switch (contentType) {
    case "video":
      return MEDIA_PLACEHOLDERS.VIDEO;
    case "audio":
      return MEDIA_PLACEHOLDERS.AUDIO;
    case "url":
      return MEDIA_PLACEHOLDERS.URL;
    case "image":
    default:
      return MEDIA_PLACEHOLDERS.IMAGE;
  }
}

/**
 * Check if content is media (image, video, or audio)
 */
export function isMediaContent(content: Content | null): boolean {
  return Boolean(content) && isMediaType(content.content_type);
}

/**
 * Check if a content type string is a media type
 */
export function isMediaType(contentType: Content["content_type"] | undefined): contentType is MediaType {
  return contentType === "image" || contentType === "video" || contentType === "audio" || contentType === "url";
}
