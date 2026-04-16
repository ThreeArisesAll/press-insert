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
export const MEDIA_PLACEHOLDERS = {
  IMAGE: "[Image]",
  VIDEO: "[Video]",
  AUDIO: "[Audio]",
} as const;

/** Media content types */
export const MEDIA_TYPES = ["image", "video", "audio"] as const;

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
    case "image":
    default:
      return MEDIA_PLACEHOLDERS.IMAGE;
  }
}

/**
 * Check if content is media (image, video, or audio)
 */
export function isMediaContent(content: Content | null): boolean {
  if (!content) return false;
  return MEDIA_TYPES.includes(content.content_type as any);
}

/**
 * Check if a content type string is a media type
 */
export function isMediaType(contentType: string | undefined): boolean {
  return MEDIA_TYPES.includes(contentType as any);
}
