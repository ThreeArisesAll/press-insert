/**
 * Content Type Utilities
 *
 * Helper functions for working with content types, especially media placeholders.
 */

import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";

// ============================================================================
// Constants
// ============================================================================

/** Media type placeholders */
export const MEDIA_PLACEHOLDERS = { IMAGE: "[Image]", VIDEO: "[Video]", AUDIO: "[Audio]", URL: "[URL]" } as const;

/** Media content types */
export const MEDIA_TYPES = [CONTENT_TYPE.IMAGE, CONTENT_TYPE.VIDEO, CONTENT_TYPE.AUDIO, CONTENT_TYPE.URL] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Get the placeholder text for a media content type
 */
export function getMediaPlaceholder(contentType: string | undefined): string {
  switch (contentType) {
    case CONTENT_TYPE.VIDEO:
      return MEDIA_PLACEHOLDERS.VIDEO;
    case CONTENT_TYPE.AUDIO:
      return MEDIA_PLACEHOLDERS.AUDIO;
    case CONTENT_TYPE.URL:
      return MEDIA_PLACEHOLDERS.URL;
    case CONTENT_TYPE.IMAGE:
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
  return (
    contentType === CONTENT_TYPE.IMAGE ||
    contentType === CONTENT_TYPE.VIDEO ||
    contentType === CONTENT_TYPE.AUDIO ||
    contentType === CONTENT_TYPE.URL
  );
}
