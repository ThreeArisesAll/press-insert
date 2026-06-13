/**
 * ContentList 虚拟化行组件模块
 *
 * 本模块包含 VirtualizedContentRow 组件：
 * - 作为 react-window List 的行组件
 * - 根据 index 从 sortedContents 获取数据
 * - 处理 AI overlay 的 z-index
 *
 * @module ContentList/VirtualizedContentRow
 */

import { useI18n } from "../../i18n";
import { useNotificationStore } from "../../store";
import { RowComponentProps } from "react-window";
import type { ContentId, LibraryId } from "../../types";
import type { VirtualizedRowProps } from "./types";
import { BaseContentItem } from "./BaseContentItem";
import { ROW_GAP } from "./constants";
import { resolveStarToggleTargetContentIds } from "../../utils/starToggle";
import { playSound } from "../../utils/sound";

/**
 * VirtualizedContentRow 组件
 *
 * 职责：
 * 1. 根据 index 从 sortedContents 获取对应的 Content
 * 2. 计算 AI overlay 是否在此行打开（用于 z-index 控制）
 * 3. 渲染 BaseContentItem
 */
export const VirtualizedContentRow = ({
  index,
  style,
  sortedContents,
  libraryId,
  aiOverlayOpenContentId,
  selectedContentId,
  selectedContentIds,
  showContentItemTooltip,
  aiEngineConfig,
  resolveStarActionLabel,
  onSelect,
  onMiddleClickInsert,
  onToggleStar,
  onEdit,
  onInsert,
  onMove,
  onDelete,
  onApplyAiResult,
  onAiOverlayVisibilityChange,
  onContextMenuOpen,
  onSaveAsNewContent,
  updatingStarIds,
  contentSortMode,
  swapSourceContentIds,
  isSwapSourceStarred,
  onSwapActivate,
  onSwapExecute,
}: RowComponentProps<VirtualizedRowProps>): React.ReactElement | null => {
  const content = sortedContents[index];
  if (!content) return null;
  const { t } = useI18n();

  const isAiOverlayOpenOnRow = aiOverlayOpenContentId === content.id;
  const starActionTargetContentIds = resolveStarToggleTargetContentIds(content.id, selectedContentIds);
  const isSelected = selectedContentIds.includes(content.id) || selectedContentId === content.id;

  const handleSelect = (event: React.MouseEvent<HTMLDivElement>) => {
    if (swapSourceContentIds.length > 0 && !swapSourceContentIds.includes(content.id)) {
      if (isSwapSourceStarred !== null && content.is_starred !== isSwapSourceStarred) {
        playSound("/sounds/cancel-1.mp3");
        useNotificationStore.getState().enqueue({ message: t("contentItem.swapCrossGroupDisabled"), type: "error" });
        return;
      }
      return onSwapExecute(content.id);
    }
    onSelect(content.id, event);
  };

  const handleMiddleClickInsert = (event: React.MouseEvent) => {
    onMiddleClickInsert(content.id, event);
  };

  const actions = {
    onToggleStar: (cid: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => onToggleStar(cid, e, contentIds),
    onEdit: (cid: ContentId) => onEdit(cid),
    onInsert: (cid: ContentId, contentIds?: ContentId[]) => onInsert(cid, contentIds),
    onMove: (cid: ContentId, contentIds?: ContentId[]) => onMove(cid, contentIds),
    onDelete: (cid: ContentId, contentIds?: ContentId[]) => onDelete(cid, contentIds),
    onApplyAiResult: (cid: ContentId, nextValue: string) => onApplyAiResult(cid, nextValue),
    onSaveAsNewContent:
      onSaveAsNewContent ? (text: string, lid: LibraryId) => onSaveAsNewContent!(text, lid) : undefined,
    onSwapActivate: (cid: ContentId) => onSwapActivate(cid),
    onSwapExecute: (targetCid: ContentId) => onSwapExecute(targetCid),
  };

  return (
    <div
      style={{
        ...style,
        width: "100%",
        boxSizing: "border-box",
        paddingBottom: ROW_GAP,
        zIndex: isAiOverlayOpenOnRow ? 80 : style.zIndex,
      }}
    >
      <BaseContentItem
        content={content}
        config={{
          isSelected,
          containerClassName: "cursor-pointer touch-none select-none gap-3 p-3 h-full",
          containerProps: { onClick: handleSelect, onMouseDownCapture: handleMiddleClickInsert },
        }}
        actions={actions}
        isStarUpdating={updatingStarIds.has(content.id)}
        showContentItemTooltip={showContentItemTooltip}
        aiEngineConfig={aiEngineConfig}
        starActionTargetContentIds={starActionTargetContentIds}
        resolveStarActionLabel={resolveStarActionLabel}
        onAiOverlayVisibilityChange={(open) => onAiOverlayVisibilityChange(content.id, open)}
        onContextMenuOpen={onContextMenuOpen}
        contentSortMode={contentSortMode}
        swapSourceContentIds={swapSourceContentIds}
        isSwapSourceStarred={isSwapSourceStarred}
      />
    </div>
  );
};
