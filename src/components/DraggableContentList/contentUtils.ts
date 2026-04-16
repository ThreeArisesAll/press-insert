/**
 * DraggableContentList 内容渲染工具模块
 *
 * 本模块包含内容项渲染所需的纯函数工具：
 * - getContentPreview: 获取内容预览文本
 * - truncateTextForDisplay: 用于显示的文本截断
 *
 * 注意：这些是不依赖 React 状态的纯函数
 *
 * @module DraggableContentList/contentUtils
 */

import { Content } from "../../types";
import { truncateText } from "../../utils/textTruncation";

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
  if (content.content_type === "text") {
    return content.text_value || "";
  }
  if (content.content_type === "video") {
    return "";
  }
  if (content.content_type === "audio") {
    return "";
  }
  return "[Image]";
};

/**
 * 获取内容预览文本（用于拖拽overlay显示）
 *
 * 视频和音频类型返回笔记文本而非空字符串
 */
export const getDragOverlayContentPreview = (content: Content): string => {
  if (content.content_type === "text") {
    return content.text_value || "";
  }
  if (content.content_type === "video") {
    return content.note_text || "";
  }
  if (content.content_type === "audio") {
    return content.note_text || "";
  }
  return "[Image]";
};

/**
 * 根据内容类型获取拖拽overlay显示的文本
 */
export const getDragOverlayDisplayText = (content: Content, maxLength: number = 50): string => {
  const preview = getDragOverlayContentPreview(content);

  if (content.content_type === "text") {
    return truncateText(preview, maxLength);
  }
  if (content.content_type === "video") {
    return truncateText(preview, maxLength);
  }
  if (content.content_type === "audio") {
    return truncateText(preview, maxLength);
  }
  return "[Image]";
};
