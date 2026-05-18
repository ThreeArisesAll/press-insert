/**
 * SortableLibraryItem 组件
 *
 * 支持可排序的 library 项，可参与父级 DndContext 的 sortable context。
 * 内部的 DroppableLibraryZone 允许内容项被拖放到此 library 中。
 *
 * @module LibraryList/SortableLibraryItem
 */

import React, { useCallback } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { LibraryItem } from "../LibraryItem";
import { DroppableLibraryZone } from "../DroppableLibraryZone";
import type { SortableLibraryItemProps } from "./types";

export const SortableLibraryItem: React.FC<SortableLibraryItemProps> = ({
  library,
  isSelected,
  disableHoverStyle = false,
  onSelect,
  onContextMenu,
  onRename,
  onDelete,
  registerItemNode,
  dragSourceLibraryId,
  dragOverLibraryId,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({
    id: library.id,
    disabled: library.isClipboardHistory,
    data: { type: "library", library },
  });

  const style = {
    transform: transform ? `translate3d(${transform.x}px, 0, 0)` : undefined,
    opacity: isDragging ? 0.5 : 1,
    transition: isDragging ? "none" : undefined,
  };

  const parsedLibraryId = Number(library.id);
  const libraryIdNum = Number.isInteger(parsedLibraryId) ? parsedLibraryId : null;

  const handleNodeRef = useCallback(
    (node: HTMLDivElement | null) => {
      setNodeRef(node);
      registerItemNode(library.id, node);
    },
    [library.id, registerItemNode, setNodeRef],
  );

  const dndKeyDownListener = listeners?.onKeyDown;
  const filteredDndListeners =
    library.isClipboardHistory ?
      {}
    : {
        ...listeners,
        onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onSelect();
            return;
          }
          dndKeyDownListener?.(event);
        },
      };

  const item = (
    <div ref={handleNodeRef} style={style}>
      <LibraryItem
        id={library.id}
        name={library.name}
        contentCount={library.contentCount}
        isSelected={isSelected}
        isClipboardHistory={library.isClipboardHistory || false}
        disableHoverStyle={disableHoverStyle}
        onSelect={onSelect}
        onContextMenu={onContextMenu}
        onRename={onRename}
        onDelete={onDelete}
        dndAttributes={library.isClipboardHistory ? {} : attributes}
        dndListeners={filteredDndListeners}
      />
    </div>
  );

  if (libraryIdNum === null) {
    return item;
  }

  return (
    <DroppableLibraryZone
      libraryId={libraryIdNum}
      isDraggingOver={
        dragSourceLibraryId !== null && dragSourceLibraryId !== libraryIdNum && dragOverLibraryId === libraryIdNum
      }
    >
      {item}
    </DroppableLibraryZone>
  );
};
