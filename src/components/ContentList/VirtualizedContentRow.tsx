/**
 * ContentList 虚拟化行组件模块
 *
 * 本模块包含 VirtualizedContentRow 组件：
 * - 作为 react-window List 的行组件
 * - 根据 index 从 sortedContents 获取数据
 * - 管理隐藏/显示逻辑（拖拽时隐藏原位置）
 * - 处理 AI overlay 的 z-index
 *
 * @module ContentList/VirtualizedContentRow
 */

import { RowComponentProps } from "react-window";
import type { VirtualizedRowProps } from "./types";
import { SortableContentItem } from "./SortableContentItem";
import { BaseContentItem } from "./BaseContentItem";
import { DRAG_ROW_GAP } from "./constants";
import { resolveStarToggleTargetContentIds } from "../../utils/starToggle";

/**
 * VirtualizedContentRow 组件
 *
 * 职责：
 * 1. 根据 index 从 sortedContents 获取对应的 Content
 * 2. 计算当前行是否应该隐藏（拖拽源位置）
 * 3. 计算 AI overlay 是否在此行打开（用于 z-index 控制）
 * 4. 渲染 SortableContentItem
 *
 * 注意：此组件必须使用 React.memo 但不能自定义比较函数，
 * 因为 react-window 会在每次渲染时传入新的 props 对象。
 */
export const VirtualizedContentRow = ({
  index,
  style,
  sortedContents,
  libraryId,
  activeSortableId,
  aiOverlayOpenSortableId,
  activeDragSelectionContentIds,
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
  isSortable,
}: RowComponentProps<VirtualizedRowProps>): React.ReactElement | null => {
  const content = sortedContents[index];
  if (!content) return null;

  const sortableId = `${content.id}-${libraryId}`;
  const shouldHideWhileDragging = activeSortableId === sortableId;
  const isAiOverlayOpenOnRow = aiOverlayOpenSortableId === sortableId;
  const isInActiveDragSelection = activeDragSelectionContentIds.includes(content.id);
  const starActionTargetContentIds = resolveStarToggleTargetContentIds(
    content.id,
    selectedContentIds,
  );
  const isSelected = selectedContentIds.includes(content.id) || selectedContentId === content.id;

  const handleSelect = (event: React.MouseEvent<HTMLDivElement>) => {
    onSelect(content.id, event);
  };

  const handleMiddleClickInsert = (event: React.MouseEvent) => {
    onMiddleClickInsert(content.id, event);
  };

  const actions = {
    onToggleStar: (cid: number, e: React.MouseEvent, contentIds?: number[]) =>
      onToggleStar(cid, e, contentIds),
    onEdit: (cid: number) => onEdit(cid),
    onInsert: (cid: number, contentIds?: number[]) => onInsert(cid, contentIds),
    onMove: (cid: number, contentIds?: number[]) => onMove(cid, contentIds),
    onDelete: (cid: number, contentIds?: number[]) => onDelete(cid, contentIds),
    onApplyAiResult: (cid: number, nextValue: string) => onApplyAiResult(cid, nextValue),
    onSaveAsNewContent: onSaveAsNewContent
      ? (text: string, lid: number) => onSaveAsNewContent!(text, lid)
      : undefined,
  };

  return (
    <div
      style={{
        ...style,
        width: "100%",
        boxSizing: "border-box",
        paddingBottom: DRAG_ROW_GAP,
        zIndex: isAiOverlayOpenOnRow ? 80 : style.zIndex,
      }}
    >
      {isSortable ? (
        <SortableContentItem
          content={content}
          libraryId={libraryId}
          isSelected={isSelected}
          showContentItemTooltip={showContentItemTooltip}
          aiEngineConfig={aiEngineConfig}
          starActionTargetContentIds={starActionTargetContentIds}
          resolveStarActionLabel={resolveStarActionLabel}
          hideWhileDragging={shouldHideWhileDragging}
          isInActiveDragSelection={isInActiveDragSelection}
          onSelect={onSelect}
          onMiddleClickInsert={onMiddleClickInsert}
          onToggleStar={onToggleStar}
          onEdit={onEdit}
          onInsert={onInsert}
          onMove={onMove}
          onDelete={onDelete}
          onApplyAiResult={onApplyAiResult}
          onAiOverlayVisibilityChange={onAiOverlayVisibilityChange}
          onContextMenuOpen={onContextMenuOpen}
          onSaveAsNewContent={onSaveAsNewContent}
          isStarUpdating={updatingStarIds.has(content.id)}
        />
      ) : (
        <BaseContentItem
          content={content}
          config={{
            isSelected,
            containerClassName: "cursor-pointer touch-none select-none gap-3 p-3 h-full",
            containerProps: {
              onClick: handleSelect,
              onMouseDownCapture: handleMiddleClickInsert,
            },
          }}
          actions={actions}
          isStarUpdating={updatingStarIds.has(content.id)}
          showContentItemTooltip={showContentItemTooltip}
          aiEngineConfig={aiEngineConfig}
          starActionTargetContentIds={starActionTargetContentIds}
          resolveStarActionLabel={resolveStarActionLabel}
          onAiOverlayVisibilityChange={(open) => onAiOverlayVisibilityChange(sortableId, open)}
          onContextMenuOpen={onContextMenuOpen}
        />
      )}
    </div>
  );
};
