import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDndMonitor } from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { useI18n } from "../i18n";
import { LibraryItem } from "./LibraryItem";
import { DroppableLibraryZone } from "./DroppableLibraryZone";
import { MoreContentIndicator, TopContentIndicator } from "./ScrollEdgeIndicators";
import { Tooltip } from "./Tooltip";
import { Library as LibraryType } from "../types";
import { resolveDestinationIndexFromInsertion } from "../utils/contentReorder";
import { useProjectedLibraryReorderStore } from "../store";
import {
  getDraggedCenterX,
  getPointerClientXFromActivatorEvent,
  getPointerClientYFromActivatorEvent,
  getLibraryAutoScrollDelta,
  resolveLibraryInsertionIndexFromDraggedCenter,
} from "../utils/libraryReorder";

/**
 * Simplified library interface for LibraryList component
 *
 * Note: This component uses string IDs for compatibility with @dnd-kit's
 * sortable context, which requires stable string identifiers. The global
 * Library type uses number IDs. Conversion happens at component boundaries.
 */
export interface Library {
  id: string;
  name: string;
  contentCount: number;
  isClipboardHistory?: boolean;
}

export interface LibraryListProps {
  libraries: Library[];
  selectedLibraryId: string;
  onSelectLibrary: (libraryId: string) => void;
  onReorder: (libraries: LibraryType[]) => void;
  onCreateLibrary?: () => void;
  onLibraryContextMenu?: (libraryId: string, event: React.MouseEvent) => void;
  onRenameLibrary?: (libraryId: string) => void;
  onDeleteLibrary?: (libraryId: string) => void;
}

interface ContentDragRuntime {
  sourceLibraryId: number | null;
  pointerClientX: number | null;
  pointerClientY: number | null;
}

function createEmptyContentDragRuntime(): ContentDragRuntime {
  return {
    sourceLibraryId: null,
    pointerClientX: null,
    pointerClientY: null,
  };
}

/**
 * SortableLibraryItem - A library item that can be reordered within the list
 *
 * Uses useSortable to participate in the parent DndContext's sortable context.
 * The droppable zone inside allows content items to be dropped into this library.
 */
interface SortableLibraryItemProps {
  library: Library;
  isSelected: boolean;
  disableHoverStyle?: boolean;
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onRename?: () => void;
  onDelete?: () => void;
  registerItemNode: (libraryId: string, node: HTMLDivElement | null) => void;
  /** Source library ID during drag (used to highlight valid drop targets) */
  dragSourceLibraryId: number | null;
  /** Current library ID hovered as drop target during content drag */
  dragOverLibraryId: number | null;
}

const SortableLibraryItem: React.FC<SortableLibraryItemProps> = ({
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
    data: {
      type: "library", // Distinguish from content items in the parent context
      library,
    },
  });

  // Apply transform without Y-axis translation (horizontal only)
  const style = {
    transform: transform
      ? `translate3d(${transform.x}px, 0, 0)` // Lock Y to 0
      : undefined,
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
    [library.id, registerItemNode, setNodeRef]
  );

  // Keep Enter as library selection/confirm key and prevent it from
  // activating keyboard-based sortable drag.
  const dndKeyDownListener = listeners?.onKeyDown;
  const filteredDndListeners = library.isClipboardHistory
    ? {}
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
        dragSourceLibraryId !== null &&
        dragSourceLibraryId !== libraryIdNum &&
        dragOverLibraryId === libraryIdNum
      }
    >
      {item}
    </DroppableLibraryZone>
  );
};

export const LibraryList: React.FC<LibraryListProps> = ({
  libraries,
  selectedLibraryId,
  onSelectLibrary,
  onReorder,
  onCreateLibrary,
  onLibraryContextMenu,
  onRenameLibrary,
  onDeleteLibrary,
}) => {
  const { t } = useI18n();

  // Track source library ID during drag to highlight valid drop targets
  const [dragSourceLibraryId, setDragSourceLibraryId] = useState<number | null>(null);
  const [dragOverLibraryId, setDragOverLibraryId] = useState<number | null>(null);
  const [libraryDropLine, setLibraryDropLine] = useState<{ visible: boolean; left: number }>({
    visible: false,
    left: 0,
  });
  const [libraryDragPreview, setLibraryDragPreview] = useState<{
    activeLibraryId: string | null;
    insertionIndex: number | null;
  }>({
    activeLibraryId: null,
    insertionIndex: null,
  });
  const [showLeftEdgeFade, setShowLeftEdgeFade] = useState(false);
  const [showRightEdgeFade, setShowRightEdgeFade] = useState(false);
  const [isAllLibrariesMenuOpen, setIsAllLibrariesMenuOpen] = useState(false);
  const [allLibrariesQuery, setAllLibrariesQuery] = useState("");
  const [isShiftPressed, setIsShiftPressed] = useState(false);
  const [allLibrariesScrollContainer, setAllLibrariesScrollContainer] =
    useState<HTMLUListElement | null>(null);
  const stripViewportRef = useRef<HTMLDivElement>(null);
  const listStripRef = useRef<HTMLDivElement>(null);
  const allLibrariesMenuRef = useRef<HTMLDivElement>(null);
  const allLibrariesButtonRef = useRef<HTMLButtonElement>(null);
  const allLibrariesListRef = useRef<HTMLUListElement>(null);
  const sortableItemNodesRef = useRef(new Map<string, HTMLDivElement>());
  const contentDragRuntimeRef = useRef<ContentDragRuntime>(createEmptyContentDragRuntime());
  const libraryDragRuntimeRef = useRef<{
    activeLibraryId: string | null;
    dragCenterX: number | null;
    pointerClientX: number | null;
    pointerToCenterOffsetX: number | null;
  }>({
    activeLibraryId: null,
    dragCenterX: null,
    pointerClientX: null,
    pointerToCenterOffsetX: null,
  });
  const setProjectedLibraryReorderPlacement = useProjectedLibraryReorderStore(
    (state) => state.setProjectedLibraryReorderPlacement
  );
  const clearProjectedLibraryReorderPlacement = useProjectedLibraryReorderStore(
    (state) => state.clearProjectedLibraryReorderPlacement
  );
  const resetContentDragRuntime = useCallback(() => {
    contentDragRuntimeRef.current = createEmptyContentDragRuntime();
  }, []);
  const setContentDragRuntimeFromActivator = useCallback(
    (sourceLibraryId: number, activatorEvent: Event | null | undefined) => {
      contentDragRuntimeRef.current = {
        sourceLibraryId,
        pointerClientX: getPointerClientXFromActivatorEvent(activatorEvent),
        pointerClientY: getPointerClientYFromActivatorEvent(activatorEvent),
      };
    },
    []
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const resolveFocusedLibraryItem = (event: KeyboardEvent): HTMLElement | null => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const targetLibraryItem = target?.closest<HTMLElement>("[data-library-item]") ?? null;
      if (targetLibraryItem) {
        return targetLibraryItem;
      }

      const activeElement = document.activeElement;
      if (!(activeElement instanceof HTMLElement)) {
        return null;
      }

      return activeElement.closest<HTMLElement>("[data-library-item]");
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        setIsShiftPressed(true);
        return;
      }

      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const focusedLibraryItem = resolveFocusedLibraryItem(event);
        focusedLibraryItem?.blur();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        setIsShiftPressed(false);
      }
    };

    const handleWindowBlur = () => {
      setIsShiftPressed(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
      setIsShiftPressed(false);
    };
  }, []);

  const parseLibraryOverId = (overId: string | null): number | null => {
    if (!overId) return null;
    if (overId.startsWith("library-")) {
      const parsed = Number(overId.replace("library-", ""));
      return Number.isNaN(parsed) || !libraries.some((lib) => Number(lib.id) === parsed)
        ? null
        : parsed;
    }
    if (libraries.some((lib) => lib.id === overId)) {
      const parsed = Number(overId);
      return Number.isNaN(parsed) ? null : parsed;
    }
    return null;
  };

  // Use DnD monitor to track drag events
  useDndMonitor({
    onDragStart: (event) => {
      const activeData = event.active.data.current as
        | { type?: string; libraryId?: number }
        | undefined;
      if (activeData?.type === "content" && activeData?.libraryId !== undefined) {
        setDragSourceLibraryId(activeData.libraryId);
        setDragOverLibraryId(null);
        setContentDragRuntimeFromActivator(activeData.libraryId, event.activatorEvent);
        clearLibraryReorderProjection();
      } else if (activeData?.type === "library") {
        setDragSourceLibraryId(null);
        setDragOverLibraryId(null);
        resetContentDragRuntime();
        const initialDragCenterX = getDraggedCenterX(event.active.rect?.current, 0);
        const initialPointerClientX = getPointerClientXFromActivatorEvent(event.activatorEvent);
        libraryDragRuntimeRef.current = {
          activeLibraryId: String(event.active.id),
          dragCenterX: initialDragCenterX,
          pointerClientX: initialPointerClientX,
          pointerToCenterOffsetX:
            initialPointerClientX != null && initialDragCenterX != null
              ? initialDragCenterX - initialPointerClientX
              : null,
        };
        setLibraryDragPreview({
          activeLibraryId: String(event.active.id),
          insertionIndex: null,
        });
        computeAndApplyLibraryReorderProjection();
      } else {
        setDragSourceLibraryId(null);
        setDragOverLibraryId(null);
        resetContentDragRuntime();
        clearLibraryReorderProjection();
      }
    },
    onDragMove: (event) => {
      const activeData = event.active.data.current as
        | { type?: string; libraryId?: number }
        | undefined;
      if (activeData?.type === "library") {
        setDragSourceLibraryId(null);
        setDragOverLibraryId(null);
        const fallbackDragCenterX = getDraggedCenterX(
          event.active.rect?.current,
          event.delta?.x ?? 0
        );
        const { pointerClientX, pointerToCenterOffsetX } = libraryDragRuntimeRef.current;
        const adjustedPointerDragCenterX =
          pointerClientX != null && pointerToCenterOffsetX != null
            ? pointerClientX + pointerToCenterOffsetX
            : null;
        libraryDragRuntimeRef.current = {
          activeLibraryId: String(event.active.id),
          dragCenterX: adjustedPointerDragCenterX ?? fallbackDragCenterX,
          pointerClientX,
          pointerToCenterOffsetX,
        };
        computeAndApplyLibraryReorderProjection();
        return;
      }

      if (activeData?.type !== "content" || activeData?.libraryId == null) {
        setDragOverLibraryId(null);
        resetContentDragRuntime();
        clearLibraryReorderProjection();
        return;
      }

      const overId = event.over?.id ? String(event.over.id) : null;
      const overLibraryId = parseLibraryOverId(overId);
      const isCrossLibraryTarget = overLibraryId !== null && overLibraryId !== activeData.libraryId;
      setDragOverLibraryId(isCrossLibraryTarget ? overLibraryId : null);
      clearLibraryReorderProjection();
    },
    onDragEnd: () => {
      setDragSourceLibraryId(null);
      setDragOverLibraryId(null);
      resetContentDragRuntime();
      resetLibraryReorderUi();
    },
    onDragCancel: () => {
      setDragSourceLibraryId(null);
      setDragOverLibraryId(null);
      resetContentDragRuntime();
      clearLibraryReorderProjection();
    },
  });

  const customLibraries = libraries.filter((lib) => !lib.isClipboardHistory);
  const clipboardLibrary = libraries.find((lib) => lib.isClipboardHistory);
  const isReorderingLibraries = libraryDragPreview.activeLibraryId !== null;
  const normalizedAllLibrariesQuery = allLibrariesQuery.trim().toLowerCase();
  const hideLibraryDropLine = useCallback(() => {
    setLibraryDropLine((previous) => {
      if (!previous.visible) {
        return previous;
      }
      return {
        ...previous,
        visible: false,
      };
    });
  }, []);
  const resetLibraryReorderUi = useCallback(() => {
    libraryDragRuntimeRef.current = {
      activeLibraryId: null,
      dragCenterX: null,
      pointerClientX: null,
      pointerToCenterOffsetX: null,
    };
    setLibraryDragPreview({
      activeLibraryId: null,
      insertionIndex: null,
    });
    hideLibraryDropLine();
  }, [hideLibraryDropLine]);
  const clearLibraryReorderProjection = useCallback(() => {
    resetLibraryReorderUi();
    clearProjectedLibraryReorderPlacement();
  }, [clearProjectedLibraryReorderPlacement, resetLibraryReorderUi]);
  const registerItemNode = useCallback((libraryId: string, node: HTMLDivElement | null) => {
    if (node) {
      sortableItemNodesRef.current.set(libraryId, node);
      return;
    }
    sortableItemNodesRef.current.delete(libraryId);
  }, []);
  const updateLibraryDragPointerClientX = useCallback((clientX: number) => {
    if (Number.isNaN(clientX)) {
      return;
    }

    if (!libraryDragRuntimeRef.current.activeLibraryId) {
      return;
    }

    if (
      libraryDragRuntimeRef.current.pointerClientX != null &&
      Math.abs(libraryDragRuntimeRef.current.pointerClientX - clientX) < 0.5
    ) {
      return;
    }

    libraryDragRuntimeRef.current = {
      ...libraryDragRuntimeRef.current,
      dragCenterX:
        libraryDragRuntimeRef.current.pointerToCenterOffsetX != null
          ? clientX + libraryDragRuntimeRef.current.pointerToCenterOffsetX
          : clientX,
      pointerClientX: clientX,
    };
  }, []);
  const updateContentDragPointer = useCallback((clientX: number, clientY: number) => {
    if (contentDragRuntimeRef.current.sourceLibraryId == null) {
      return;
    }

    const nextPointerClientX = Number.isNaN(clientX)
      ? contentDragRuntimeRef.current.pointerClientX
      : clientX;
    const nextPointerClientY = Number.isNaN(clientY)
      ? contentDragRuntimeRef.current.pointerClientY
      : clientY;

    if (
      contentDragRuntimeRef.current.pointerClientX != null &&
      contentDragRuntimeRef.current.pointerClientY != null &&
      nextPointerClientX != null &&
      nextPointerClientY != null &&
      Math.abs(contentDragRuntimeRef.current.pointerClientX - nextPointerClientX) < 0.5 &&
      Math.abs(contentDragRuntimeRef.current.pointerClientY - nextPointerClientY) < 0.5
    ) {
      return;
    }

    contentDragRuntimeRef.current = {
      ...contentDragRuntimeRef.current,
      pointerClientX: nextPointerClientX,
      pointerClientY: nextPointerClientY,
    };
  }, []);
  const autoScrollLibraryStrip = useCallback(
    (pointerClientX: number | null, pointerClientY: number | null) => {
      const strip = listStripRef.current;
      if (!strip || pointerClientX == null || pointerClientY == null) {
        return;
      }

      const stripRect = strip.getBoundingClientRect();
      if (pointerClientY < stripRect.top || pointerClientY > stripRect.bottom) {
        return;
      }

      const autoScrollDelta = getLibraryAutoScrollDelta(pointerClientX, stripRect);
      if (autoScrollDelta === 0) {
        return;
      }

      const maxScrollLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
      const nextScrollLeft = Math.max(
        0,
        Math.min(strip.scrollLeft + autoScrollDelta, maxScrollLeft)
      );
      if (nextScrollLeft !== strip.scrollLeft) {
        strip.scrollLeft = nextScrollLeft;
      }
    },
    []
  );
  const computeLibraryInsertionIndex = useCallback(
    (activeLibraryId: string | null, dragCenterX: number | null): number | null => {
      if (!activeLibraryId) {
        return null;
      }

      return resolveLibraryInsertionIndexFromDraggedCenter({
        activeLibraryId,
        dragCenterX,
        orderedLibraryIds: customLibraries.map((library) => library.id),
        getItemRect: (libraryId) => {
          return sortableItemNodesRef.current.get(libraryId)?.getBoundingClientRect() ?? null;
        },
      });
    },
    [customLibraries]
  );
  const computeAndApplyLibraryReorderProjection = useCallback(() => {
    const { activeLibraryId, dragCenterX } = libraryDragRuntimeRef.current;
    if (!activeLibraryId) {
      clearProjectedLibraryReorderPlacement();
      hideLibraryDropLine();
      return;
    }

    const strip = listStripRef.current;
    if (!strip) {
      return;
    }

    const stripRect = strip.getBoundingClientRect();
    const autoScrollDelta = getLibraryAutoScrollDelta(dragCenterX, stripRect);
    if (autoScrollDelta !== 0) {
      const maxScrollLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
      const nextScrollLeft = Math.max(
        0,
        Math.min(strip.scrollLeft + autoScrollDelta, maxScrollLeft)
      );
      if (nextScrollLeft !== strip.scrollLeft) {
        strip.scrollLeft = nextScrollLeft;
      }
    }

    const insertionIndex = computeLibraryInsertionIndex(activeLibraryId, dragCenterX);
    if (insertionIndex == null) {
      clearProjectedLibraryReorderPlacement();
      hideLibraryDropLine();
      return;
    }

    setProjectedLibraryReorderPlacement({
      activeLibraryId,
      insertionIndex,
    });
    setLibraryDragPreview((previous) => {
      if (
        previous.activeLibraryId === activeLibraryId &&
        previous.insertionIndex === insertionIndex
      ) {
        return previous;
      }
      return {
        activeLibraryId,
        insertionIndex,
      };
    });
  }, [
    clearProjectedLibraryReorderPlacement,
    computeLibraryInsertionIndex,
    hideLibraryDropLine,
    setProjectedLibraryReorderPlacement,
  ]);

  useEffect(() => {
    if (dragSourceLibraryId == null) {
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      updateContentDragPointer(event.clientX, event.clientY);
    };
    const handleMouseMove = (event: MouseEvent) => {
      updateContentDragPointer(event.clientX, event.clientY);
    };
    const handleTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0] || event.changedTouches[0];
      if (!touch) {
        return;
      }
      updateContentDragPointer(touch.clientX, touch.clientY);
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("touchmove", handleTouchMove);
    };
  }, [dragSourceLibraryId, updateContentDragPointer]);

  useEffect(() => {
    if (!libraryDragPreview.activeLibraryId) {
      return;
    }

    // DnD Kit's move delta is already modifier-adjusted. Track the raw pointer so
    // library projection can still reach the last gap when the dragged tab is
    // visually clamped by the scroll container edge.
    const handlePointerMove = (event: PointerEvent) => {
      updateLibraryDragPointerClientX(event.clientX);
    };
    const handleMouseMove = (event: MouseEvent) => {
      updateLibraryDragPointerClientX(event.clientX);
    };
    const handleTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0] || event.changedTouches[0];
      if (!touch) {
        return;
      }
      updateLibraryDragPointerClientX(touch.clientX);
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("touchmove", handleTouchMove);
    };
  }, [libraryDragPreview.activeLibraryId, updateLibraryDragPointerClientX]);
  const syncLibraryDropLine = useCallback(
    (activeLibraryId: string | null, insertionIndex: number | null) => {
      if (!activeLibraryId || insertionIndex === null) {
        hideLibraryDropLine();
        return;
      }

      const activeIndex = customLibraries.findIndex((library) => library.id === activeLibraryId);
      if (activeIndex === -1) {
        hideLibraryDropLine();
        return;
      }

      const destinationIndex = resolveDestinationIndexFromInsertion(
        insertionIndex,
        activeIndex,
        customLibraries.length
      );
      if (destinationIndex === activeIndex) {
        hideLibraryDropLine();
        return;
      }

      const viewportNode = stripViewportRef.current;
      if (!viewportNode) {
        hideLibraryDropLine();
        return;
      }

      const viewportRect = viewportNode.getBoundingClientRect();
      let previousLibrary: Library | null = null;
      for (let index = insertionIndex - 1; index >= 0; index -= 1) {
        const candidate = customLibraries[index];
        if (candidate && candidate.id !== activeLibraryId) {
          previousLibrary = candidate;
          break;
        }
      }

      let nextLibrary: Library | null = null;
      for (let index = insertionIndex; index < customLibraries.length; index += 1) {
        const candidate = customLibraries[index];
        if (candidate && candidate.id !== activeLibraryId) {
          nextLibrary = candidate;
          break;
        }
      }

      const previousNode = previousLibrary
        ? sortableItemNodesRef.current.get(previousLibrary.id) ?? null
        : null;
      const nextNode = nextLibrary
        ? sortableItemNodesRef.current.get(nextLibrary.id) ?? null
        : null;
      if (!previousNode && !nextNode) {
        hideLibraryDropLine();
        return;
      }

      let insertionX: number;
      if (previousNode && nextNode) {
        const previousRect = previousNode.getBoundingClientRect();
        const nextRect = nextNode.getBoundingClientRect();
        insertionX = (previousRect.right + nextRect.left) / 2;
      } else if (previousNode) {
        insertionX = previousNode.getBoundingClientRect().right;
      } else {
        insertionX = nextNode!.getBoundingClientRect().left;
      }

      const left = Math.max(0, insertionX - viewportRect.left);

      setLibraryDropLine((previous) => {
        if (previous.visible && Math.abs(previous.left - left) < 0.5) {
          return previous;
        }
        return {
          visible: true,
          left,
        };
      });
    },
    [customLibraries, hideLibraryDropLine]
  );
  const visibleAllLibraries = useMemo(() => {
    if (!normalizedAllLibrariesQuery) {
      return libraries;
    }
    return libraries.filter((library) =>
      library.name.toLowerCase().includes(normalizedAllLibrariesQuery)
    );
  }, [libraries, normalizedAllLibrariesQuery]);

  const resolveActiveAllLibrariesScrollContainer = useCallback(() => {
    if (allLibrariesScrollContainer?.isConnected) {
      return allLibrariesScrollContainer;
    }
    return allLibrariesListRef.current;
  }, [allLibrariesScrollContainer]);

  useEffect(() => {
    if (!isAllLibrariesMenuOpen) {
      setAllLibrariesQuery("");
      setAllLibrariesScrollContainer(null);
      return;
    }

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (allLibrariesMenuRef.current?.contains(target)) {
        return;
      }
      if (allLibrariesButtonRef.current?.contains(target)) {
        return;
      }
      setIsAllLibrariesMenuOpen(false);
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [isAllLibrariesMenuOpen]);

  useEffect(() => {
    if (!isAllLibrariesMenuOpen) {
      return;
    }

    const syncScrollContainer = () => {
      const nextNode = allLibrariesListRef.current;
      setAllLibrariesScrollContainer((previous) => (previous === nextNode ? previous : nextNode));
    };

    syncScrollContainer();
    const rafId = window.requestAnimationFrame(syncScrollContainer);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isAllLibrariesMenuOpen, visibleAllLibraries.length]);

  const handleSelectLibraryFromMenu = useCallback(
    (libraryId: string) => {
      onSelectLibrary(libraryId);
      setIsAllLibrariesMenuOpen(false);
    },
    [onSelectLibrary]
  );

  const handleAllLibrariesSearchKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsAllLibrariesMenuOpen(false);
        allLibrariesButtonRef.current?.focus();
        return;
      }

      if (event.key === "Enter" && visibleAllLibraries.length > 0) {
        event.preventDefault();
        handleSelectLibraryFromMenu(visibleAllLibraries[0].id);
      }
    },
    [handleSelectLibraryFromMenu, visibleAllLibraries]
  );

  const handleListWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const strip = listStripRef.current;
    if (!strip) {
      return;
    }

    const canScrollHorizontally = strip.scrollWidth > strip.clientWidth;
    if (!canScrollHorizontally) {
      return;
    }

    const horizontalDelta = event.deltaX !== 0 ? event.deltaX : event.deltaY;
    if (horizontalDelta === 0) {
      return;
    }

    strip.scrollLeft += horizontalDelta;
    event.preventDefault();
  }, []);

  const listEdgeMaskStyle = useMemo(() => {
    const EDGE_FADE_WIDTH = 32;
    let maskImage: string | null = null;

    if (showLeftEdgeFade && showRightEdgeFade) {
      maskImage = `linear-gradient(to right, transparent 0px, black ${EDGE_FADE_WIDTH}px, black calc(100% - ${EDGE_FADE_WIDTH}px), transparent 100%)`;
    } else if (showLeftEdgeFade) {
      maskImage = `linear-gradient(to right, transparent 0px, black ${EDGE_FADE_WIDTH}px, black 100%)`;
    } else if (showRightEdgeFade) {
      maskImage = `linear-gradient(to right, black 0px, black calc(100% - ${EDGE_FADE_WIDTH}px), transparent 100%)`;
    }

    if (!maskImage) {
      return undefined;
    }

    return {
      WebkitMaskImage: maskImage,
      maskImage,
      WebkitMaskRepeat: "no-repeat",
      maskRepeat: "no-repeat",
      WebkitMaskSize: "100% 100%",
      maskSize: "100% 100%",
    } as React.CSSProperties;
  }, [showLeftEdgeFade, showRightEdgeFade]);

  const syncEdgeFades = useCallback(() => {
    const strip = listStripRef.current;
    if (!strip) {
      setShowLeftEdgeFade(false);
      setShowRightEdgeFade(false);
      return;
    }

    const maxScrollLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
    const hasOverflow = maxScrollLeft > 1;
    if (!hasOverflow) {
      setShowLeftEdgeFade(false);
      setShowRightEdgeFade(false);
      return;
    }

    const epsilon = 1;
    setShowLeftEdgeFade(strip.scrollLeft > epsilon);
    setShowRightEdgeFade(strip.scrollLeft < maxScrollLeft - epsilon);
  }, []);

  useEffect(() => {
    syncEdgeFades();
  }, [libraries, syncEdgeFades]);

  useEffect(() => {
    if (typeof window === "undefined" || libraryDragPreview.activeLibraryId) {
      return;
    }

    const rafId = window.requestAnimationFrame(() => {
      const selectedLibraryNode = sortableItemNodesRef.current.get(selectedLibraryId);
      if (!selectedLibraryNode || !selectedLibraryNode.isConnected) {
        return;
      }

      selectedLibraryNode.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
      syncEdgeFades();
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [libraryDragPreview.activeLibraryId, selectedLibraryId, syncEdgeFades]);

  useEffect(() => {
    if (!libraryDragPreview.activeLibraryId) {
      return;
    }

    computeAndApplyLibraryReorderProjection();

    let frameId = 0;
    let cancelled = false;

    const updateFrame = () => {
      if (cancelled) {
        return;
      }
      computeAndApplyLibraryReorderProjection();
      frameId = requestAnimationFrame(updateFrame);
    };

    frameId = requestAnimationFrame(updateFrame);

    return () => {
      cancelled = true;
      if (frameId) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [computeAndApplyLibraryReorderProjection, libraryDragPreview.activeLibraryId]);

  useEffect(() => {
    if (dragSourceLibraryId == null || !isShiftPressed || libraryDragPreview.activeLibraryId) {
      return;
    }

    let frameId = 0;
    let cancelled = false;

    const updateFrame = () => {
      if (cancelled) {
        return;
      }

      autoScrollLibraryStrip(
        contentDragRuntimeRef.current.pointerClientX,
        contentDragRuntimeRef.current.pointerClientY
      );
      frameId = requestAnimationFrame(updateFrame);
    };

    frameId = requestAnimationFrame(updateFrame);

    return () => {
      cancelled = true;
      if (frameId) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [
    autoScrollLibraryStrip,
    dragSourceLibraryId,
    isShiftPressed,
    libraryDragPreview.activeLibraryId,
  ]);

  useEffect(() => {
    syncLibraryDropLine(libraryDragPreview.activeLibraryId, libraryDragPreview.insertionIndex);
  }, [libraryDragPreview, syncLibraryDropLine]);

  useEffect(() => {
    const strip = listStripRef.current;
    if (!strip) {
      return;
    }

    const handleStripScroll = () => {
      syncEdgeFades();
    };
    const handleWindowResize = () => {
      syncEdgeFades();
    };

    strip.addEventListener("scroll", handleStripScroll, { passive: true });
    window.addEventListener("resize", handleWindowResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        syncEdgeFades();
      });
      resizeObserver.observe(strip);
      if (strip.firstElementChild) {
        resizeObserver.observe(strip.firstElementChild);
      }
    }

    return () => {
      strip.removeEventListener("scroll", handleStripScroll);
      window.removeEventListener("resize", handleWindowResize);
      resizeObserver?.disconnect();
    };
  }, [syncEdgeFades]);

  useEffect(() => {
    if (!libraryDragPreview.activeLibraryId || libraryDragPreview.insertionIndex === null) {
      return;
    }

    const strip = listStripRef.current;
    if (!strip) {
      return;
    }

    const handleStripGeometryChange = () => {
      syncLibraryDropLine(libraryDragPreview.activeLibraryId, libraryDragPreview.insertionIndex);
    };

    strip.addEventListener("scroll", handleStripGeometryChange, { passive: true });
    window.addEventListener("resize", handleStripGeometryChange);

    return () => {
      strip.removeEventListener("scroll", handleStripGeometryChange);
      window.removeEventListener("resize", handleStripGeometryChange);
    };
  }, [libraryDragPreview, syncLibraryDropLine]);

  useEffect(() => {
    return () => {
      resetContentDragRuntime();
      clearLibraryReorderProjection();
    };
  }, [clearLibraryReorderProjection, resetContentDragRuntime]);

  return (
    <div className="flex items-center gap-4">
      {/* Library list */}
      <div ref={stripViewportRef} className="relative flex-1 min-w-0">
        <div
          ref={listStripRef}
          className="flex-1 overflow-x-auto overflow-y-hidden scrollbar-hide h-10 flex items-center"
          style={listEdgeMaskStyle}
          onWheel={handleListWheel}
        >
          <SortableContext
            items={customLibraries.map((lib) => lib.id)}
            strategy={horizontalListSortingStrategy}
          >
            <div className="flex items-center min-w-max rounded-md overflow-hidden">
              {clipboardLibrary && (
                <SortableLibraryItem
                  key={clipboardLibrary.id}
                  library={clipboardLibrary}
                  isSelected={selectedLibraryId === clipboardLibrary.id}
                  disableHoverStyle={isReorderingLibraries}
                  onSelect={() => onSelectLibrary(clipboardLibrary.id)}
                  onContextMenu={(e) => onLibraryContextMenu?.(clipboardLibrary.id, e)}
                  registerItemNode={registerItemNode}
                  dragSourceLibraryId={dragSourceLibraryId}
                  dragOverLibraryId={dragOverLibraryId}
                />
              )}
              {customLibraries.map((library) => (
                <SortableLibraryItem
                  key={library.id}
                  library={library}
                  isSelected={selectedLibraryId === library.id}
                  disableHoverStyle={isReorderingLibraries}
                  onSelect={() => onSelectLibrary(library.id)}
                  onContextMenu={(e) => onLibraryContextMenu?.(library.id, e)}
                  onRename={() => onRenameLibrary?.(library.id)}
                  onDelete={() => onDeleteLibrary?.(library.id)}
                  registerItemNode={registerItemNode}
                  dragSourceLibraryId={dragSourceLibraryId}
                  dragOverLibraryId={dragOverLibraryId}
                />
              ))}
            </div>
          </SortableContext>
        </div>

        {libraryDropLine.visible && (
          <div
            data-testid="library-drop-line-indicator"
            className="library-drop-line-indicator"
            style={{
              left: `${libraryDropLine.left}px`,
            }}
          />
        )}
      </div>

      {/* Library actions */}
      <div className="flex items-center flex-shrink-0">
        {/* All libraries dropdown */}
        <div className="relative" onPointerDown={(event) => event.stopPropagation()}>
          <Tooltip content={t("libraryList.title")} placement="bottom">
            <button
              ref={allLibrariesButtonRef}
              type="button"
              aria-label={t("libraryList.title")}
              aria-haspopup="dialog"
              aria-expanded={isAllLibrariesMenuOpen}
              onClick={() => setIsAllLibrariesMenuOpen((open) => !open)}
              className={`
                h-10 min-w-[104px] px-3 ${
                  onCreateLibrary ? "rounded-l-xl" : "rounded-xl"
                } text-sm font-semibold perfect-flat transition-colors duration-200
                border border-border/20
                ${
                  isAllLibrariesMenuOpen
                    ? "bg-secondary text-background border-secondary"
                    : "bg-surface text-foreground hover:bg-surface-variant"
                }
              `}
            >
              {t("libraryList.sectionLabel")}
            </button>
          </Tooltip>

          {isAllLibrariesMenuOpen && (
            <div
              ref={allLibrariesMenuRef}
              role="dialog"
              aria-label={t("libraryList.title")}
              className="
                absolute right-0 top-full mt-2 z-30 w-72 rounded-xl border border-border/20 bg-surface-variant
                perfect-flat overflow-hidden
              "
            >
              <div className="p-2 border-b border-border/20">
                <input
                  type="text"
                  value={allLibrariesQuery}
                  onChange={(event) => setAllLibrariesQuery(event.target.value)}
                  onKeyDown={handleAllLibrariesSearchKeyDown}
                  placeholder={t("libraryList.searchPlaceholder")}
                  aria-label={t("libraryList.searchPlaceholder")}
                  autoFocus
                  className="w-full px-3 py-2 rounded-md bg-background text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
                />
              </div>

              {visibleAllLibraries.length === 0 ? (
                <p className="p-3 text-xs text-foreground-variant">{t("libraryList.noResults")}</p>
              ) : (
                <div className="relative">
                  <TopContentIndicator
                    scrollContainer={resolveActiveAllLibrariesScrollContainer()}
                    isEmpty={false}
                    backgroundColor="hsl(var(--surface-variant))"
                  />
                  <ul ref={allLibrariesListRef} className="max-h-64 overflow-y-auto scrollbar-hide">
                    {visibleAllLibraries.map((library) => {
                      const isSelected = selectedLibraryId === library.id;
                      return (
                        <li key={`all-libraries-item-${library.id}`}>
                          <button
                            type="button"
                            onClick={() => handleSelectLibraryFromMenu(library.id)}
                            className={`
                              w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat
                              flex items-center justify-between gap-3
                              ${
                                isSelected
                                  ? "bg-secondary font-bold"
                                  : "text-foreground/70 hover:bg-primary"
                              }
                            `}
                          >
                            <span className="truncate">
                              {library.isClipboardHistory
                                ? t("libraryList.clipboardName")
                                : library.name}
                            </span>
                            <span
                              className={
                                isSelected
                                  ? "text-foreground font-bold"
                                  : "text-foreground/70 text-xs"
                              }
                            >
                              ({library.contentCount})
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <MoreContentIndicator
                    scrollContainer={resolveActiveAllLibrariesScrollContainer()}
                    isEmpty={false}
                    backgroundColor="hsl(var(--surface-variant))"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {onCreateLibrary && (
          <Tooltip content={t("libraryList.createNew")} placement="bottom">
            <button
              type="button"
              aria-label={t("libraryList.createNew")}
              onClick={onCreateLibrary}
              className="
                h-10 min-w-[104px] px-3 rounded-r-xl text-sm font-semibold perfect-flat transition-colors duration-200
                border-y border-r border-border/20 bg-surface text-foreground hover:bg-surface-variant
              "
            >
              {t("libraryList.createLabel")}
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
};
