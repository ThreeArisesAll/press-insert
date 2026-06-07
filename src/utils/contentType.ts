/**
 * Content Type Utilities
 *
 * Helper functions for working with content types.
 * The canonical source of content type metadata is contentTypeRegistry.
 */

import type { Content } from "../types";
import { contentTypeRegistry } from "./contentTypeRegistry";

// Re-export the registry and its types
export { contentTypeRegistry } from "./contentTypeRegistry";
export type { ContentTypeDefinition, ContentPreviewComponentProps } from "./contentTypeRegistry";

// ============================================================================
// Constants
// ============================================================================

/** Media type placeholders — derived from registry */
export const MEDIA_PLACEHOLDERS = {
  IMAGE: "[Image]",
  VIDEO: "[Video]",
  AUDIO: "[Audio]",
  URL: "[URL]",
  PDF: "[PDF]",
} as const;

/**
 * Get the placeholder text for a content type.
 * Uses the registry definition if available, falls back to a generic placeholder.
 */
export function getMediaPlaceholder(contentType: string | undefined): string {
  if (!contentType) return "[Image]";
  const def = contentTypeRegistry.get(contentType);
  if (def?.placeholder) return def.placeholder;
  return "[Image]";
}

/**
 * Check if content is media (image, video, audio, url, pdf, etc.)
 */
export function isMediaContent(content: Content | null): boolean {
  return Boolean(content) && contentTypeRegistry.isMedia(content.content_type);
}

/**
 * Check if a content type string is a media type.
 * Delegates to the registry.
 */
export function isMediaType(contentType: Content["content_type"] | undefined): boolean {
  if (!contentType) return false;
  return contentTypeRegistry.isMedia(contentType);
}
