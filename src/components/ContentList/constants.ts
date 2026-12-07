import { Content } from "../../types";
import { CONTENT_TYPE } from "../../constants/contentType";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";
import { detectColorSwatch } from "../../utils/colorSwatch";

export const ROW_GAP = 1;
export const TEXT_ITEM_HEIGHT = 48;
export const TEXT_ROW_HEIGHT = TEXT_ITEM_HEIGHT + ROW_GAP;
export const CONTENT_PREVIEW_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LINES = 2;
export const PAGE_JUMP_SIZE = 10;

const TEXT_PADDING = 24;
const TEXT_SIDEBAR_HEIGHT = 24;
const TEXT_MAIN_LINE = 20;
const COLOR_SWATCH_MAIN_HEIGHT = 32;
const TEXT_META_LINE = 17;

export const getContentRowHeight = (content: Content): number => {
  if (contentTypeRegistry.hasFullHeightPreview(content)) {
    return TEXT_ITEM_HEIGHT * 2 + ROW_GAP;
  }
  if (content.content_type === CONTENT_TYPE.TEXT) {
    const isColorSwatch = Boolean(detectColorSwatch(content.text_value));
    const mainHeight = isColorSwatch ? COLOR_SWATCH_MAIN_HEIGHT : TEXT_MAIN_LINE;
    const metaLineCount = [content.note_text?.trim(), content.rapid_alias?.trim()].filter(Boolean).length;
    const textHeight = mainHeight + metaLineCount * TEXT_META_LINE;
    return TEXT_PADDING + Math.max(textHeight, TEXT_SIDEBAR_HEIGHT) + ROW_GAP;
  }
  return TEXT_ROW_HEIGHT;
};
