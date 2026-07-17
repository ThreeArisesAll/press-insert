import { Content } from "../../types";
import { CONTENT_TYPE } from "../../constants/contentType";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";

export const ROW_GAP = 1;
export const TEXT_ITEM_HEIGHT = 48;
export const TEXT_ROW_HEIGHT = TEXT_ITEM_HEIGHT + ROW_GAP;
const META_LINE_HEIGHT = 20;
export const CONTENT_PREVIEW_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LINES = 2;
export const PAGE_JUMP_SIZE = 10;

export const getContentRowHeight = (content: Content): number => {
  if (contentTypeRegistry.hasFullHeightPreview(content)) {
    return TEXT_ITEM_HEIGHT * 2 + ROW_GAP;
  }
  if (content.content_type === CONTENT_TYPE.TEXT) {
    const metaLineCount = [content.note_text?.trim(), content.rapid_alias?.trim()].filter(Boolean).length;
    return TEXT_ITEM_HEIGHT + metaLineCount * META_LINE_HEIGHT + ROW_GAP;
  }
  return TEXT_ROW_HEIGHT;
};
