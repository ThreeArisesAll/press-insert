/**
 * ContentList virtualized row component module
 *
 * This module contains the VirtualizedContentRow component:
 * - Serves as the row component for react-window List
 * - Retrieves data from sortedContents based on index
 * - Handles AI overlay z-index
 *
 * @module ContentList/VirtualizedContentRow
 */

import React, { useState } from "react";
import { useI18n } from "../../i18n";
import { useNotificationStore } from "../../store";
import { RowComponentProps } from "react-window";
import type { VirtualizedRowProps } from "./types";
import { BaseContentItem } from "./BaseContentItem";
import { ROW_GAP } from "./constants";
import { resolveStarToggleTargetContentIds } from "../../utils/starToggle";
import { playSound } from "../../utils/sound";
import { beginContentDrag, endContentDrag, readContentDrag } from "../../utils/dragTransfer";

/**
 * VirtualizedContentRow component
 *
 * Responsibilities:
 * 1. Retrieves corresponding Content from sortedContents based on index
 * 2. Calculates whether AI overlay is open on this row (for z-index control)
 * 3. Renders BaseContentItem (both single-column virtualized row & 2-column split grid card)
 */
export const VirtualizedContentRow = ({
  index,
  style,
  sortedContents,
  libraryId,
  aiOverlayOpenContentId,
  selectedContentId,
  focusContentId,
  selectedContentIds,
  showContentItemTooltip,
  aiEngineConfig,
  resolveStarActionLabel,
  onSelect,
  onMiddleClickInsert,
  onToggleStar,
  onEdit,
  onInsert,
  onDelete,
  onDuplicate,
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
  onDragDropReorder,
  isGridCard = false,
}: RowComponentProps<VirtualizedRowProps>): React.ReactElement | null => {
  const { t } = useI18n();
  const [isDragOver, setIsDragOver] = useState(false);

  const content = sortedContents[index];
  if (!content) return null;

  const isAiOverlayOpenOnRow = aiOverlayOpenContentId === content.id;
  const starActionTargetContentIds = resolveStarToggleTargetContentIds(content.id, selectedContentIds);
  const isSelected = selectedContentIds.includes(content.id) || selectedContentId === content.id;
  const activeFocusId = focusContentId ?? selectedContentId;
  const isFocused = isSelected && activeFocusId === content.id;
  const selectionOrder = selectedContentIds.length >= 2 ? selectedContentIds.indexOf(content.id) + 1 : 0;

  const handleSelect = (event: React.MouseEvent<HTMLDivElement>) => {
    // ponytail: non-manual sort + swap active → card-body click disabled. Position swap
    // is sort-determined (meaningless) and this list is single-library so every click
    // only errored with swapSameLibraryDisabled. Use the ArrowUpDown button to execute
    // cross-library move; Escape cancels. Guard auto-clears when swap closes.
    if (contentSortMode !== "manual" && swapSourceContentIds.length > 0) {
      return;
    }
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

  const handleDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && target.closest("input, textarea, select")) {
      event.preventDefault();
      return;
    }
    const draggedIds =
      selectedContentIds.length > 1 && selectedContentIds.includes(content.id) ? [...selectedContentIds] : [content.id];
    beginContentDrag(event.dataTransfer, draggedIds, content.library_id);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!onDragDropReorder || contentSortMode !== "manual") return;
    const payload = readContentDrag(event.dataTransfer);
    if (!payload || payload.contentIds.includes(content.id)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    if (!isDragOver) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    setIsDragOver(false);
    if (!onDragDropReorder || contentSortMode !== "manual") return;
    const payload = readContentDrag(event.dataTransfer);
    if (!payload || payload.contentIds.includes(content.id)) return;
    event.preventDefault();
    event.stopPropagation();
    endContentDrag();
    onDragDropReorder(payload.contentIds, content.id);
  };

  const handleDragEnd = () => {
    setIsDragOver(false);
    endContentDrag();
  };

  const actions = {
    onToggleStar,
    onEdit,
    onInsert,
    onDelete,
    onDuplicate,
    onApplyAiResult,
    onSaveAsNewContent,
    onSwapActivate,
    onSwapExecute,
  };

  const item = (
    <BaseContentItem
      content={content}
      config={{
        isSelected,
        isFocused,
        isGridCard,
        isDragOver,
        selectionOrder: selectionOrder > 0 ? selectionOrder : undefined,
        containerClassName:
          isGridCard ?
            "cursor-pointer select-none gap-2.5 px-3 py-2.5 h-full min-h-[82px]"
          : "cursor-pointer touch-none select-none gap-3 px-4 py-3 h-full",
        containerProps: {
          onClick: handleSelect,
          onMouseDownCapture: handleMiddleClickInsert,
          draggable: swapSourceContentIds.length === 0,
          onDragStart: handleDragStart,
          onDragOver: handleDragOver,
          onDragLeave: handleDragLeave,
          onDrop: handleDrop,
          onDragEnd: handleDragEnd,
        },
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
    />
  );

  if (isGridCard) {
    return (
      <div
        className="min-w-0 h-full"
        style={{ zIndex: isAiOverlayOpenOnRow ? 80 : undefined }}
        data-library-id={libraryId}
      >
        {item}
      </div>
    );
  }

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
      {item}
    </div>
  );
};
