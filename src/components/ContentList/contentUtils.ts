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
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";

// ============================================================
// 内容预览
// ============================================================

/**
 * 获取内容预览文本
 *
 * Uses the ContentTypeRegistry to resolve the display value
 * for any registered content type.
 */
export const getContentPreview = (content: Content): string => {
  return contentTypeRegistry.getDisplayValue(content);
};
