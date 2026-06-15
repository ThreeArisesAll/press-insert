/**
 * ContentList Constants Module
 *
 * This module contains all constants configuration for the content list, including:
 * - Row height calculation constants
 * - Content preview related constants
 *
 * @module ContentList/constants
 */

import { Content } from "../../types";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";

// ============================================================
// Row Height Constants
// ============================================================

/** Gap between rows */
export const ROW_GAP = 1;

/** Text content item height */
export const TEXT_ITEM_HEIGHT = 48;

/** Total height of text content row (including gap) */
export const TEXT_ROW_HEIGHT = TEXT_ITEM_HEIGHT + ROW_GAP;

/** Height of image/video/audio content row (double text height plus gap) */
export const IMAGE_ROW_HEIGHT = TEXT_ITEM_HEIGHT * 2 + ROW_GAP;

// ============================================================
// Content Preview Constants
// ============================================================

/** Content preview max length */
export const CONTENT_PREVIEW_MAX_LENGTH = 320;

/** Content item tooltip max length */
export const CONTENT_ITEM_TOOLTIP_MAX_LENGTH = 320;

/** Content item tooltip max lines */
export const CONTENT_ITEM_TOOLTIP_MAX_LINES = 2;

/** PageUp / PageDown keyboard pagination fixed step size */
export const PAGE_JUMP_SIZE = 10;

/** Sort mode selector height */
export const SORT_MODE_SELECTOR_HEIGHT = 40;

// ============================================================
// Row Height Calculation Functions
// ============================================================

/**
 * Get the corresponding row height based on content type
 * - Image type: use image row height
 * - Content with video/audio/note images: use image row height
 * - Others: use text row height
 */
export const getContentRowHeight = (content: Content): number => {
  if (contentTypeRegistry.hasFullHeightPreview(content)) {
    return IMAGE_ROW_HEIGHT;
  }
  return TEXT_ROW_HEIGHT;
};
