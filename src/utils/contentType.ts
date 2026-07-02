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

/** Placeholder text for non-text content types */
export const CONTENT_PLACEHOLDERS = { FILE: "[File]", URL: "[URL]" } as const;

/**
 * Get the placeholder text for a content type.
 * Uses the registry definition if available, falls back to a generic placeholder.
 */
export function getContentPlaceholder(contentType: string | undefined): string {
  if (!contentType) return "[File]";
  const def = contentTypeRegistry.get(contentType);
  if (def?.placeholder) return def.placeholder;
  return "[File]";
}

/**
 * Check if content is FILE type (vs text/url).
 */
export function isFileContent(content: Content | null): boolean {
  return content != null && contentTypeRegistry.isFile(content.content_type);
}
