import type { ComponentType } from "react";
import { CONTENT_TYPE } from "../constants/contentType";
import type { Content } from "../types";
import { Type, Link, File } from "../components/Icon";
import { TextPreview } from "../components/ContentList/TextPreview";
import { UrlPreview } from "../components/ContentList/UrlPreview";
import { FilePreviewRouter } from "../components/ContentList/FilePreviewRouter";

export interface ContentPreviewComponentProps {
  content: Content;
  isSelected: boolean;
}

export interface ContentTypeDefinition {
  type: Content["content_type"];
  labelKey: string;
  icon: ComponentType<{ className?: string }>;
  isFile: boolean;
  filePathField?: keyof Content;
  displayValueField?: keyof Content;
  placeholder: string;
  borderColor: "primary" | "tertiary" | "surface-variant";
  hasFullHeight: boolean;
  PreviewComponent: ComponentType<ContentPreviewComponentProps>;
}

const CONTENT_TYPE_DEFS: Record<string, ContentTypeDefinition> = {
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

export const contentTypeRegistry = {
  get(type: string): ContentTypeDefinition | undefined {
    return CONTENT_TYPE_DEFS[type];
  },

  isFile(type: string): boolean {
    return CONTENT_TYPE_DEFS[type]?.isFile ?? false;
  },

  getDisplayValue(content: Content): string {
    const def = CONTENT_TYPE_DEFS[content.content_type];
    if (!def) return "";
    if (!def.displayValueField) return def.placeholder;
    const value = content[def.displayValueField];
    return typeof value === "string" && value.length > 0 ? value : def.placeholder;
  },

  hasFullHeightPreview(content: Content): boolean {
    const def = CONTENT_TYPE_DEFS[content.content_type];
    if (!def?.hasFullHeight) return false;
    if (content.content_type === CONTENT_TYPE.URL) return true;
    if (!def.filePathField) return false;
    const path = content[def.filePathField];
    return typeof path === "string" && path.length > 0;
  },
};
