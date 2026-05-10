/**
 * ContentList 拖拽覆盖层组件模块
 *
 * 本模块包含 DragOverlayItem 组件：
 * - 显示拖拽过程中的预览内容
 * - 显示源库名称（跨库拖拽时）
 *
 * @module ContentList/DragOverlayItem
 */

import React, { useMemo } from "react";
import { useI18n } from "../../i18n";
import { getContentRapidId } from "../../utils/contentRapidId";
import { getDragOverlayDisplayText } from "./contentUtils";
import type { DragOverlayItemProps } from "./types";

/**
 * DragOverlayItem 组件
 *
 * 用于在拖拽过程中显示被拖拽内容的预览。
 * 显示内容：
 * - ID 标签
 * - 截断的预览文本（根据内容类型）
 * - 源库名称（如果是跨库拖拽）
 */
export const DragOverlayItem: React.FC<DragOverlayItemProps> = ({ content, sourceLibraryName }) => {
  const { t } = useI18n();
  const displayText = useMemo(() => getDragOverlayDisplayText(content, 50), [content]);

  return (
    <div className="flex items-center gap-3 p-3 rounded-lg bg-surface border-2 border-secondary">
      <div className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-md text-sm font-semibold bg-surface-variant">
        {getContentRapidId(content)}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm truncate">{displayText}</p>
        {sourceLibraryName && (
          <p className="text-xs text-foreground-variant">
            {t("contentList.fromLibrary", { libraryName: sourceLibraryName })}
          </p>
        )}
      </div>
    </div>
  );
};
