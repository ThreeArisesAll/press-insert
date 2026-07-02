import { Content } from "../../types";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";

export const ROW_GAP = 1;
export const TEXT_ITEM_HEIGHT = 48;
export const TEXT_ROW_HEIGHT = TEXT_ITEM_HEIGHT + ROW_GAP;
export const IMAGE_ROW_HEIGHT = TEXT_ITEM_HEIGHT * 2 + ROW_GAP;
export const CONTENT_PREVIEW_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LENGTH = 320;
export const CONTENT_ITEM_TOOLTIP_MAX_LINES = 2;
export const PAGE_JUMP_SIZE = 10;
export const SORT_MODE_SELECTOR_HEIGHT = 40;

export const getContentRowHeight = (content: Content): number => {
  if (contentTypeRegistry.hasFullHeightPreview(content)) {
    return IMAGE_ROW_HEIGHT;
  }
  return TEXT_ROW_HEIGHT;
};
