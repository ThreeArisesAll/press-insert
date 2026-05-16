/**
 * ContentList 可排序内容项组件模块
 *
 * 本模块包含 SortableContentItem 组件：
 * - 使用 @dnd-kit 的 useSortable 封装
 * - 支持同库排序和跨库拖拽
 * - 管理拖拽样式和属性
 * - 构建渲染配置和动作回调
 *
 * @module ContentList/SortableContentItem
 */

import React, { useCallback, useMemo } from "react";
import { useSortable } from "@dnd-kit/sortable";
import type {
  SortableContentItemProps,
  ContentItemRenderConfig,
  ContentItemActions,
} from "./types";
import { BaseContentItem } from "./BaseContentItem";

/**
 * SortableContentItem 组件
 *
 * 特性：
 * - 使用 useSortable 同时支持同库排序和跨库拖拽
 * - Sortable ID 格式为 "contentId-libraryId"
 * - 拖拽时保持样式静态，transform 由父组件控制
 * - React.memo 优化避免不必要的重渲染
 */
export const SortableContentItem: React.FC<SortableContentItemProps> = React.memo(
  ({
    content,
    libraryId,
    isSelected,
    showContentItemTooltip,
    aiEngineConfig,
    starActionTargetContentIds,
    resolveStarActionLabel,
    hideWhileDragging = false,
    isInActiveDragSelection = false,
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
    isStarUpdating = false,
  }) => {
    // Use combined ID (contentId-libraryId) to support cross-library drag
    const sortableId = `${content.id}-${libraryId}`;

    const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({
      id: sortableId,
      data: {
        content,
        libraryId,
        type: "content",
      },
      transition: null, // Disable sortable transition for lower drag CPU cost
    });

    const shouldApplyUnifiedDragVisual =
      (isDragging && hideWhileDragging) || isInActiveDragSelection;

    // Keep dragged item attached to pointer and let all members of an
    // active dragged multi-selection share the same hidden visual.
    const style = useMemo<React.CSSProperties>(
      () => ({
        transform:
          isDragging && transform
            ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
            : undefined,
        zIndex: isDragging ? 10 : undefined,
        opacity: shouldApplyUnifiedDragVisual ? 0 : undefined,
        // Keep hidden drag-group rows from swallowing pointer hit-tests.
        pointerEvents: shouldApplyUnifiedDragVisual ? "none" : undefined,
        transition: shouldApplyUnifiedDragVisual ? "opacity 120ms ease-out" : "none",
      }),
      [isDragging, shouldApplyUnifiedDragVisual, transform],
    );

    // Middle mouse button handler for quick insert
    const handleMiddleMouseDown = useCallback(
      (e: React.MouseEvent) => {
        if (e.button !== 1) {
          return;
        }

        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest('button, a, input, textarea, select, [contenteditable="true"]')) {
          return;
        }

        onMiddleClickInsert(content.id, e);
      },
      [content.id, onMiddleClickInsert],
    );

    const handlePointerDownCapture = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button === 0 && event.ctrlKey) {
        event.stopPropagation();
      }
    }, []);

    // Build render configuration
    const config = useMemo<ContentItemRenderConfig>(
      () => ({
        isSelected,
        containerClassName: "h-full cursor-pointer touch-none select-none gap-3 p-3",
        style,
        containerProps: {
          ref: setNodeRef,
          onClick: (event) => onSelect(content.id, event),
          onMouseDownCapture: handleMiddleMouseDown,
          onPointerDownCapture: handlePointerDownCapture,
          "data-library-id": libraryId,
          "data-is-dragging": isDragging.toString(), // For CSS-based opacity control
          "data-drag-selection-active": shouldApplyUnifiedDragVisual.toString(),
          "data-sortable-id": sortableId,
          ...attributes,
          ...listeners,
        },
      }),
      [
        attributes,
        content.id,
        handleMiddleMouseDown,
        handlePointerDownCapture,
        isDragging,
        shouldApplyUnifiedDragVisual,
        isSelected,
        libraryId,
        listeners,
        onSelect,
        setNodeRef,
        style,
      ],
    );

    // Build action callbacks
    const actions = useMemo<ContentItemActions>(
      () => ({
        onToggleStar,
        onEdit,
        onInsert,
        onMove,
        onDelete,
        onApplyAiResult,
        onSaveAsNewContent,
      }),
      [onApplyAiResult, onDelete, onEdit, onInsert, onMove, onToggleStar, onSaveAsNewContent],
    );

    const handleAiOverlayVisibilityChange = useCallback(
      (open: boolean) => {
        onAiOverlayVisibilityChange(sortableId, open);
      },
      [onAiOverlayVisibilityChange, sortableId],
    );

    return (
      <BaseContentItem
        content={content}
        config={config}
        actions={actions}
        isStarUpdating={isStarUpdating}
        showContentItemTooltip={showContentItemTooltip}
        aiEngineConfig={aiEngineConfig}
        starActionTargetContentIds={starActionTargetContentIds}
        resolveStarActionLabel={resolveStarActionLabel}
        onAiOverlayVisibilityChange={handleAiOverlayVisibilityChange}
        onContextMenuOpen={onContextMenuOpen}
      />
    );
  },
  (prev, next) => {
    // Compare content by ID and properties, not by reference
    const tagsEqual =
      prev.content.tags?.length === next.content.tags?.length &&
      (prev.content.tags ?? []).every((tag, i) => tag === next.content.tags?.[i]);
    const contentEquals =
      prev.content.id === next.content.id &&
      prev.content.text_value === next.content.text_value &&
      prev.content.image_path === next.content.image_path &&
      prev.content.video_path === next.content.video_path &&
      prev.content.audio_path === next.content.audio_path &&
      prev.content.note_text === next.content.note_text &&
      prev.content.is_starred === next.content.is_starred &&
      prev.content.position === next.content.position &&
      prev.content.updated_at === next.content.updated_at &&
      tagsEqual;

    // Note: We don't compare function references (onSelect, onToggleStar, etc.)
    // because parent components may not wrap them in useCallback.
    // The actions object is memoized inside this component, so re-renders
    // only occur when content, libraryId, or selection state changes.
    return (
      contentEquals &&
      prev.libraryId === next.libraryId &&
      prev.isSelected === next.isSelected &&
      prev.showContentItemTooltip === next.showContentItemTooltip &&
      prev.aiEngineConfig === next.aiEngineConfig &&
      prev.starActionTargetContentIds.length === next.starActionTargetContentIds.length &&
      prev.starActionTargetContentIds.every((contentId, index) => {
        return contentId === next.starActionTargetContentIds[index];
      }) &&
      prev.hideWhileDragging === next.hideWhileDragging &&
      prev.isInActiveDragSelection === next.isInActiveDragSelection &&
      prev.onContextMenuOpen === next.onContextMenuOpen &&
      prev.isStarUpdating === next.isStarUpdating
    );
  },
);
