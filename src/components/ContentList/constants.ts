import { Content } from "../../types";
import { CONTENT_TYPE } from "../../constants/contentType";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";

export const ROW_GAP = 1;
export const TEXT_ITEM_HEIGHT = 48;
export const TEXT_ROW_HEIGHT = TEXT_ITEM_HEIGHT + ROW_GAP;
export const CONTENT_PREVIEW_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LINES = 2;
export const PAGE_JUMP_SIZE = 10;

// TEXT card layout constants (derived from actual CSS):
//   container: p-3 → 24px vertical padding
//   sidebar (Rapid ID label / action buttons): py-1 (8px) + text-xs line-height (16px) = 24px
//   main text line: text-xs + explicit lineHeight 1.25rem = 20px
//   each meta line (note / rapid alias): gap-0.5 (2px) + text-[10px] inherited line-height 1.5 (15px) = 17px
//   items-center → item height = padding + max(textHeight, sidebarHeight)
const TEXT_PADDING = 24;
const TEXT_SIDEBAR_HEIGHT = 24;
const TEXT_MAIN_LINE = 20;
const TEXT_META_LINE = 17;

export const getContentRowHeight = (content: Content): number => {
  if (contentTypeRegistry.hasFullHeightPreview(content)) {
    return TEXT_ITEM_HEIGHT * 2 + ROW_GAP;
  }
  if (content.content_type === CONTENT_TYPE.TEXT) {
    const metaLineCount = [content.note_text?.trim(), content.rapid_alias?.trim()].filter(Boolean).length;
    const textHeight = TEXT_MAIN_LINE + metaLineCount * TEXT_META_LINE;
    return TEXT_PADDING + Math.max(textHeight, TEXT_SIDEBAR_HEIGHT) + ROW_GAP;
  }
  return TEXT_ROW_HEIGHT;
};
