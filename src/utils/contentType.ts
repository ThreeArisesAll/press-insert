/**
 * Content Type Utilities
 *
 * Helper functions for working with content types.
 * The canonical source of content type metadata is contentTypeRegistry.
 */

import type { Content } from "../types";
import { contentTypeRegistry } from "./contentTypeRegistry";
import { CONTENT_TYPE } from "../constants/contentType";

// Re-export the registry and its types
export { contentTypeRegistry } from "./contentTypeRegistry";
export type { ContentTypeDefinition, ContentPreviewComponentProps } from "./contentTypeRegistry";

// ============================================================================
// Constants
// ============================================================================

/**
 * Get the placeholder text for a content type.
 * Uses the registry definition if available, falls back to a generic file placeholder.
 */
export function getContentPlaceholder(contentType: string | undefined): string {
  if (!contentType) return "[File]";
  const def = contentTypeRegistry.get(contentType);
  if (def) return def.placeholder;
  return "[File]";
}

/**
 * Preview text for a content item: the text/url value, or a type placeholder for files/other.
 * Returns "" for null/undefined content.
 */
export function getContentPreviewText(content: Content | null | undefined): string {
  if (!content) return "";
  if (content.content_type === CONTENT_TYPE.TEXT) return content.text_value || "";
  if (content.content_type === CONTENT_TYPE.URL) return content.url_value || "";
  return getContentPlaceholder(content.content_type);
}

/**
 * Check if content is FILE type (vs text/url).
 */
export function isFileContent(content: Content | null): boolean {
  return content != null && contentTypeRegistry.isFile(content.content_type);
}
