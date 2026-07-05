/**
 * ContentType Registry
 *
 * Centralized metadata for all content types. Adding a new content type only
 * requires adding an entry to CONTENT_TYPE_DEFS below.
 */

import type { ComponentType } from "react";
import { CONTENT_TYPE } from "../constants/contentType";
import type { Content } from "../types";
import { Type, Link, File } from "../components/Icon";
import { TextPreview } from "../components/ContentList/TextPreview";
import { UrlPreview } from "../components/ContentList/UrlPreview";
import { FilePreviewRouter } from "../components/ContentList/FilePreviewRouter";

// ============================================================================
// Types
// ============================================================================

/** Props that every preview component must accept */
export interface ContentPreviewComponentProps {
  content: Content;
  isSelected: boolean;
}

/** Complete definition of a content type's behavior and metadata */
export interface ContentTypeDefinition {
  /** The content type string identifier */
  type: Content["content_type"];
  /** i18n key for the type label (e.g., "createContent.tabText") */
  labelKey: string;
  /** Icon component rendered in DefaultThumbnail */
  icon: ComponentType<{ className?: string }>;
  /** Whether this is FILE content type */
  isFile: boolean;
  /** The Content field that holds the file path (for file-based types) */
  filePathField?: keyof Content;
  /** The Content field that holds the primary display text */
  displayValueField?: keyof Content;
  /** Placeholder text shown when no content is available (e.g., "[File]") */
  placeholder: string;
  /** Border color class: "primary" for text-like, "tertiary" for url-like, "surface-variant" for file-like */
  borderColor: "primary" | "tertiary" | "surface-variant";
  /** Whether this type gets full-height rendering in the content list */
  hasFullHeight: boolean;
  /** The preview component rendered in ContentPreview */
  PreviewComponent: ComponentType<ContentPreviewComponentProps>;
}

// ============================================================================
// Built-in Content Type Definitions
// ============================================================================

const CONTENT_TYPE_DEFS: Record<string, ContentTypeDefinition> = {
  // Text
  [CONTENT_TYPE.TEXT]: {
    type: CONTENT_TYPE.TEXT,
    labelKey: "createContent.tabText",
    icon: Type,
    isFile: false,
    displayValueField: "text_value",
    placeholder: "",
    borderColor: "primary",
    hasFullHeight: false,
    PreviewComponent: TextPreview,
  },

  // URL
  [CONTENT_TYPE.URL]: {
    type: CONTENT_TYPE.URL,
    labelKey: "createContent.tabUrl",
    icon: Link,
    isFile: false,
    displayValueField: "url_value",
    placeholder: "[URL]",
    borderColor: "tertiary",
    hasFullHeight: true,
    PreviewComponent: UrlPreview,
  },

  // File
  [CONTENT_TYPE.FILE]: {
    type: CONTENT_TYPE.FILE,
    labelKey: "createContent.tabFile",
    icon: File,
    isFile: true,
    filePathField: "file_path",
    placeholder: "[File]",
    borderColor: "surface-variant",
    hasFullHeight: true,
    PreviewComponent: FilePreviewRouter,
  },
};

// ============================================================================
// Public API
// ============================================================================

export const contentTypeRegistry = {
  /** Get a definition by type string. Returns undefined if not registered. */
  get(type: string): ContentTypeDefinition | undefined {
    return CONTENT_TYPE_DEFS[type];
  },

  /** Check if a type string is FILE content type */
  isFile(type: string): boolean {
    return CONTENT_TYPE_DEFS[type]?.isFile ?? false;
  },

  /** Get the display value from a content item using its type definition */
  getDisplayValue(content: Content): string {
    const def = CONTENT_TYPE_DEFS[content.content_type];
    if (!def) return "";
    if (!def.displayValueField) return def.placeholder;
    const value = content[def.displayValueField];
    return typeof value === "string" && value.length > 0 ? value : def.placeholder;
  },

  /** Check if a content item should render at full height */
  hasFullHeightPreview(content: Content): boolean {
    const def = CONTENT_TYPE_DEFS[content.content_type];
    if (!def?.hasFullHeight) return false;
    // URL always has full height; file types need a path
    if (content.content_type === CONTENT_TYPE.URL) return true;
    if (!def.filePathField) return false;
    const path = content[def.filePathField];
    return typeof path === "string" && path.length > 0;
  },
};
