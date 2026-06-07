/**
 * Content type constants
 *
 * Single source of truth for content type string values.
 * Use these constants instead of hardcoding "text", "image", etc.
 */
export const CONTENT_TYPE = {
  TEXT: "text",
  IMAGE: "image",
  VIDEO: "video",
  AUDIO: "audio",
  URL: "url",
  PDF: "pdf",
} as const;
