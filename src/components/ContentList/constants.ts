/**
 * ContentList 常量定义模块
 *
 * 本模块包含内容列表相关的所有常量配置，包括：
 * - 行高计算常量
 * - 内容预览相关常量
 *
 * @module ContentList/constants
 */

import { Content } from "../../types";
import { CONTENT_TYPE } from "../../constants/contentType";

// ============================================================
// 行高常量
// ============================================================

/** 行之间的间隙 */
export const ROW_GAP = 1;

/** 文本内容项的高度 */
export const TEXT_ITEM_HEIGHT = 48;

/** 文本内容行的总高度（包括间隙） */
export const TEXT_ROW_HEIGHT = TEXT_ITEM_HEIGHT + ROW_GAP;

/** 图片/视频/音频内容行的高度（文本高度的两倍加间隙） */
export const IMAGE_ROW_HEIGHT = TEXT_ITEM_HEIGHT * 2 + ROW_GAP;

// ============================================================
// 内容预览常量
// ============================================================

/** 内容预览最大长度 */
export const CONTENT_PREVIEW_MAX_LENGTH = 320;

/** 内容项 Tooltip 最大长度 */
export const CONTENT_ITEM_TOOLTIP_MAX_LENGTH = 320;

/** 内容项 Tooltip 最大行数 */
export const CONTENT_ITEM_TOOLTIP_MAX_LINES = 2;

/** PageUp / PageDown 键盘分页跳跃的固定步长 */
export const PAGE_JUMP_SIZE = 10;

/** Sort mode selector height */
export const SORT_MODE_SELECTOR_HEIGHT = 40;

// ============================================================
// 行高计算函数
// ============================================================

/**
 * 根据内容类型获取对应的行高度
 * - 图片类型：使用图片行高
 * - 有视频/音频/笔记图片的内容：使用图片行高
 * - 其他：使用文本行高
 */
export const getContentRowHeight = (content: Content): number => {
  if (content.content_type === CONTENT_TYPE.IMAGE) {
    return IMAGE_ROW_HEIGHT;
  }

  if (content.content_type === CONTENT_TYPE.VIDEO && content.video_path) {
    return IMAGE_ROW_HEIGHT;
  }

  if (content.content_type === CONTENT_TYPE.AUDIO && content.audio_path) {
    return IMAGE_ROW_HEIGHT;
  }

  if (content.content_type === CONTENT_TYPE.URL) {
    return IMAGE_ROW_HEIGHT;
  }

  return TEXT_ROW_HEIGHT;
};
