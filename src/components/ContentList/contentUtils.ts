/**
 * ContentList 内容渲染工具模块
 *
 * 本模块包含内容项渲染所需的纯函数工具：
 * - getContentPreview: 获取内容预览文本
 * - truncateTextForDisplay: 用于显示的文本截断
 *
 * 注意：这些是不依赖 React 状态的纯函数
 *
 * @module ContentList/contentUtils
 */

import { Content } from "../../types";
import { CONTENT_TYPE } from "../../constants/contentType";

// ============================================================
// 内容预览
// ============================================================

/**
 * 获取内容预览文本
 *
 * 根据内容类型返回预览文本：
 * - text: 返回 text_value
 * - video/audio: 返回空字符串（预览由笔记文本提供）
 * - image: 返回 "[Image]"
 */
export const getContentPreview = (content: Content): string => {
  if (content.content_type === CONTENT_TYPE.TEXT) {
    return content.text_value || "";
  }
  if (content.content_type === CONTENT_TYPE.VIDEO) {
    return "";
  }
  if (content.content_type === CONTENT_TYPE.AUDIO) {
    return "";
  }
  if (content.content_type === CONTENT_TYPE.URL) {
    return content.url_value || "";
  }
  return "[Image]";
};
