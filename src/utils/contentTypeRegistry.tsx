/**
 * ContentType Registry
 *
 * Centralized registry for all content type metadata and behavior.
 * Adding a new content type only requires:
 * 1. Adding a constant to CONTENT_TYPE in constants/contentType.ts
 * 2. Registering a definition here
 * 3. Creating a PreviewComponent
 * 4. Database migration (backend)
 *
 * This replaces the ~30 switch/case and if/else chains previously
 * scattered across the codebase.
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
  /** Whether this type requires media file handling */
  isMedia: boolean;
  /** The Content field that holds the media file path (for file-based types) */
  mediaPathField?: keyof Content;
  /** The Content field that holds the primary display text */
  displayValueField?: keyof Content;
  /** Placeholder text shown when no content is available (e.g., "[File]") */
  placeholder: string;
  /** Border color class: "primary" for text-like, "tertiary" for url-like, "surface-variant" for media-like */
  borderColor: "primary" | "tertiary" | "surface-variant";
  /** Whether this type gets full-height rendering in the content list */
  hasFullHeight: boolean;
  /** The preview component rendered in ContentPreview */
  PreviewComponent: ComponentType<ContentPreviewComponentProps>;
}

// ============================================================================
// Registry
// ============================================================================

class ContentTypeRegistry {
  private map = new Map<string, ContentTypeDefinition>();

  /** Register a content type definition */
  register(def: ContentTypeDefinition): void {
    if (this.map.has(def.type)) {
      console.warn(`ContentTypeRegistry: overwriting registration for "${def.type}"`);
    }
    this.map.set(def.type, def);
  }

  /** Get a definition by type string. Returns undefined if not registered. */
  get(type: string): ContentTypeDefinition | undefined {
    return this.map.get(type);
  }

  /** Get a definition, throwing if not found */
  getRequired(type: string): ContentTypeDefinition {
    const def = this.get(type);
    if (!def) {
      throw new Error(`ContentTypeRegistry: unknown content type "${type}"`);
    }
    return def;
  }

  /** Check if a type string is a media type */
  isMedia(type: string): boolean {
    return this.get(type)?.isMedia ?? false;
  }

  /** Get all registered definitions */
  getAll(): ContentTypeDefinition[] {
    return Array.from(this.map.values());
  }

  /** Get the display value from a content item using its type definition */
  getDisplayValue(content: Content): string {
    const def = this.get(content.content_type);
    if (!def) return "";
    if (!def.displayValueField) return def.placeholder;
    const value = content[def.displayValueField];
    return typeof value === "string" && value.length > 0 ? value : def.placeholder;
  }

  /** Check if a content item should render at full height */
  hasFullHeightPreview(content: Content): boolean {
    const def = this.get(content.content_type);
    if (!def?.hasFullHeight) return false;
    // URL always has full height; other media types need a path
    if (content.content_type === CONTENT_TYPE.URL) return true;
    if (!def.mediaPathField) return false;
    const path = content[def.mediaPathField];
    return typeof path === "string" && path.length > 0;
  }
}

/** Singleton registry instance */
export const contentTypeRegistry = new ContentTypeRegistry();

// ============================================================================
// Built-in Content Type Registrations
// ============================================================================

// Text
contentTypeRegistry.register({
  type: CONTENT_TYPE.TEXT,
  labelKey: "createContent.tabText",
  icon: Type,
  isMedia: false,
  displayValueField: "text_value",
  placeholder: "",
  borderColor: "primary",
  hasFullHeight: false,
  PreviewComponent: TextPreview,
});

// URL
contentTypeRegistry.register({
  type: CONTENT_TYPE.URL,
  labelKey: "createContent.tabUrl",
  icon: Link,
  isMedia: true,
  displayValueField: "url_value",
  placeholder: "[URL]",
  borderColor: "tertiary",
  hasFullHeight: true,
  PreviewComponent: UrlPreview,
});

// File
contentTypeRegistry.register({
  type: CONTENT_TYPE.FILE,
  labelKey: "createContent.tabFile",
  icon: File,
  isMedia: true,
  mediaPathField: "file_path",
  placeholder: "[File]",
  borderColor: "surface-variant",
  hasFullHeight: true,
  PreviewComponent: FilePreviewRouter,
});
