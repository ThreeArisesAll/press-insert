import type { Content } from "../types";
import { contentTypeRegistry } from "./contentTypeRegistry";
import { CONTENT_TYPE } from "../constants/contentType";

export { contentTypeRegistry } from "./contentTypeRegistry";
export type { ContentTypeDefinition, ContentPreviewComponentProps } from "./contentTypeRegistry";

export function getContentPlaceholder(contentType: string | undefined): string {
  if (!contentType) return "[File]";
  const def = contentTypeRegistry.get(contentType);
  if (def) return def.placeholder;
  return "[File]";
}

export function getContentPreviewText(content: Content | null | undefined): string {
  if (!content) return "";
  if (content.content_type === CONTENT_TYPE.TEXT) return content.text_value || "";
  if (content.content_type === CONTENT_TYPE.URL) return content.url_value || "";
  return getContentPlaceholder(content.content_type);
}

export function isFileContent(content: Content | null): boolean {
  return content != null && contentTypeRegistry.isFile(content.content_type);
}
