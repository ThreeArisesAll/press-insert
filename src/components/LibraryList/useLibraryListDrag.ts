/**
 * LibraryList 拖拽状态管理 Hook
 *
 * 本模块封装了 LibraryList 组件中与拖拽相关的所有状态和逻辑：
 * - 内容拖拽状态（跨 library 移动）
 * - Library 拖拽状态（library 重新排序）
 * - DnD 事件处理
 * - 指针位置追踪
 * - 自动滚动逻辑
 *
 * @module LibraryList/useLibraryListDrag
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDndMonitor } from "@dnd-kit/core";
import { useProjectedLibraryReorderStore } from "../../store";
import {
  getDraggedCenterX,
  getPointerClientXFromActivatorEvent,
  getPointerClientYFromActivatorEvent,
  getLibraryAutoScrollDelta,
  resolveLibraryInsertionIndexFromDraggedCenter,
} from "../../utils/libraryReorder";
import {
  parseLibraryOverId,
  createEmptyContentDragRuntime,
  createEmptyLibraryDragRuntime,
  filterVisibleLibraries,
} from "./libraryListDragUtils";
import type { Library, ContentDragRuntime, LibraryDragRuntime, LibraryDragPreview, DndActiveData } from "./types";

interface UseLibraryListDragProps {
  libraries: Library[];
  selectedLibraryId: string;
  customLibraries: Library[];
  listStripRef: React.RefObject<HTMLDivElement>;
}

interface UseLibraryListDragReturn {
  dragSourceLibraryId: number | null;
  dragOverLibraryId: number | null;
  libraryDragPreview: LibraryDragPreview;
  isReorderingLibraries: boolean;
  contentDragRuntimeRef: React.MutableRefObject<ContentDragRuntime>;
  libraryDragRuntimeRef: React.MutableRefObject<LibraryDragRuntime>;
  sortableItemNodesRef: React.MutableRefObject<Map<string, HTMLDivElement>>;
  registerItemNode: (libraryId: string, node: HTMLDivElement | null) => void;
  resetContentDragRuntime: () => void;
  updateContentDragPointer: (clientX: number, clientY: number) => void;
  updateLibraryDragPointerClientX: (clientX: number) => void;
  computeLibraryInsertionIndex: (activeLibraryId: string | null, dragCenterX: number | null) => number | null;
  computeAndApplyLibraryReorderProjection: () => void;
  computeAndApplyLibraryReorderProjectionWithValues: (activeLibraryId: string, dragCenterX: number | null) => void;
  hideLibraryDropLine: () => void;
  clearLibraryReorderProjection: () => void;
  resetLibraryReorderUi: () => void;
  isShiftPressed: boolean;
  setIsShiftPressed: (pressed: boolean) => void;
}

export const useLibraryListDrag = ({
  libraries,
  customLibraries,
  listStripRef,
}: UseLibraryListDragProps): UseLibraryListDragReturn => {
  const [dragSourceLibraryId, setDragSourceLibraryId] = useState<number | null>(null);
  const [dragOverLibraryId, setDragOverLibraryId] = useState<number | null>(null);
  const [libraryDragPreview, setLibraryDragPreview] = useState<LibraryDragPreview>({
    activeLibraryId: null,
    insertionIndex: null,
    visible: false,
  });
  const [isShiftPressed, setIsShiftPressed] = useState(false);

  const sortableItemNodesRef = useRef(new Map<string, HTMLDivElement>());
  const contentDragRuntimeRef = useRef<ContentDragRuntime>(createEmptyContentDragRuntime());
  const libraryDragRuntimeRef = useRef<LibraryDragRuntime>(createEmptyLibraryDragRuntime());

  const setProjectedLibraryReorderPlacement = useProjectedLibraryReorderStore(
    (state) => state.setProjectedLibraryReorderPlacement,
  );
  const clearProjectedLibraryReorderPlacement = useProjectedLibraryReorderStore(
    (state) => state.clearProjectedLibraryReorderPlacement,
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
    [],
  );

  const hideLibraryDropLine = useCallback(() => {
    setLibraryDragPreview((previous) => {
      if (previous.insertionIndex === null && !previous.visible) {
        return previous;
      }
      return { ...previous, insertionIndex: null, visible: false };
    });
  }, []);

  const resetLibraryReorderUi = useCallback(() => {
    libraryDragRuntimeRef.current = createEmptyLibraryDragRuntime();
    setLibraryDragPreview({ activeLibraryId: null, insertionIndex: null, visible: false });
    hideLibraryDropLine();
  }, [hideLibraryDropLine]);

  const clearLibraryReorderProjection = useCallback(() => {
    resetLibraryReorderUi();
    clearProjectedLibraryReorderPlacement();
  }, [clearProjectedLibraryReorderPlacement, resetLibraryReorderUi]);

  const registerItemNode = useCallback((libraryId: string, node: HTMLDivElement | null) => {
    if (node) {
      sortableItemNodesRef.current.set(libraryId, node);
    } else {
      sortableItemNodesRef.current.delete(libraryId);
    }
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
        libraryDragRuntimeRef.current.pointerToCenterOffsetX != null ?
          clientX + libraryDragRuntimeRef.current.pointerToCenterOffsetX
        : clientX,
      pointerClientX: clientX,
    };
  }, []);

  const updateContentDragPointer = useCallback((clientX: number, clientY: number) => {
    if (contentDragRuntimeRef.current.sourceLibraryId == null) {
      return;
    }

    const nextPointerClientX = Number.isNaN(clientX) ? contentDragRuntimeRef.current.pointerClientX : clientX;
    const nextPointerClientY = Number.isNaN(clientY) ? contentDragRuntimeRef.current.pointerClientY : clientY;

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
    [customLibraries],
  );

  const applyLibraryReorderProjection = useCallback(
    (activeLibraryId: string, insertionIndex: number) => {
      setProjectedLibraryReorderPlacement({ activeLibraryId, insertionIndex });
      setLibraryDragPreview((previous) => {
        if (previous.activeLibraryId === activeLibraryId && previous.insertionIndex === insertionIndex) {
          return previous;
        }
        return { activeLibraryId, insertionIndex, visible: true };
      });
    },
    [setProjectedLibraryReorderPlacement],
  );

  const computeAndApplyLibraryReorderProjection = useCallback(() => {
    const { activeLibraryId, dragCenterX } = libraryDragRuntimeRef.current;
    if (!activeLibraryId) {
      clearProjectedLibraryReorderPlacement();
      hideLibraryDropLine();
      return;
    }

    const strip = listStripRef.current;
    if (strip) {
      const stripRect = strip.getBoundingClientRect();
      const autoScrollDelta = getLibraryAutoScrollDelta(dragCenterX, stripRect);
      if (autoScrollDelta !== 0) {
        const maxScrollLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
        const nextScrollLeft = Math.max(0, Math.min(strip.scrollLeft + autoScrollDelta, maxScrollLeft));
        if (nextScrollLeft !== strip.scrollLeft) {
          strip.scrollLeft = nextScrollLeft;
        }
      }
    }

    const insertionIndex = computeLibraryInsertionIndex(activeLibraryId, dragCenterX);
    if (insertionIndex == null) {
      clearProjectedLibraryReorderPlacement();
      hideLibraryDropLine();
      return;
    }

    applyLibraryReorderProjection(activeLibraryId, insertionIndex);
  }, [
    clearProjectedLibraryReorderPlacement,
    computeLibraryInsertionIndex,
    hideLibraryDropLine,
    applyLibraryReorderProjection,
    listStripRef,
  ]);

  const computeAndApplyLibraryReorderProjectionWithValues = useCallback(
    (activeLibraryId: string, dragCenterX: number | null) => {
      if (!activeLibraryId) {
        clearProjectedLibraryReorderPlacement();
        hideLibraryDropLine();
        return;
      }

      const strip = listStripRef.current;
      if (strip) {
        const stripRect = strip.getBoundingClientRect();
        const autoScrollDelta = getLibraryAutoScrollDelta(dragCenterX, stripRect);
        if (autoScrollDelta !== 0) {
          const maxScrollLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
          const nextScrollLeft = Math.max(0, Math.min(strip.scrollLeft + autoScrollDelta, maxScrollLeft));
          if (nextScrollLeft !== strip.scrollLeft) {
            strip.scrollLeft = nextScrollLeft;
          }
        }
      }

      const insertionIndex = computeLibraryInsertionIndex(activeLibraryId, dragCenterX);
      if (insertionIndex == null) {
        clearProjectedLibraryReorderPlacement();
        hideLibraryDropLine();
        return;
      }

      applyLibraryReorderProjection(activeLibraryId, insertionIndex);
    },
    [
      clearProjectedLibraryReorderPlacement,
      computeLibraryInsertionIndex,
      hideLibraryDropLine,
      applyLibraryReorderProjection,
    ],
  );

  useDndMonitor({
    onDragStart: (event) => {
      const activeData = event.active.data.current as DndActiveData | undefined;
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
            initialPointerClientX != null && initialDragCenterX != null ?
              initialDragCenterX - initialPointerClientX
            : null,
        };
        setLibraryDragPreview({ activeLibraryId: String(event.active.id), insertionIndex: null, visible: false });
        computeAndApplyLibraryReorderProjection();
      } else {
        setDragSourceLibraryId(null);
        setDragOverLibraryId(null);
        resetContentDragRuntime();
        clearLibraryReorderProjection();
      }
    },
    onDragMove: (event) => {
      const activeData = event.active.data.current as DndActiveData | undefined;
      if (activeData?.type === "library") {
        if (!libraryDragRuntimeRef.current.activeLibraryId) {
          const initialDragCenterX = getDraggedCenterX(event.active.rect?.current, 0);
          const initialPointerClientX = getPointerClientXFromActivatorEvent(event.activatorEvent);
          libraryDragRuntimeRef.current = {
            activeLibraryId: String(event.active.id),
            dragCenterX: initialDragCenterX,
            pointerClientX: initialPointerClientX,
            pointerToCenterOffsetX:
              initialPointerClientX != null && initialDragCenterX != null ?
                initialDragCenterX - initialPointerClientX
              : null,
          };
          setLibraryDragPreview({ activeLibraryId: String(event.active.id), insertionIndex: null, visible: false });
        }

        setDragSourceLibraryId(null);
        setDragOverLibraryId(null);

        const rawPointerX = getPointerClientXFromActivatorEvent(event.activatorEvent);
        const fallbackDragCenterX = getDraggedCenterX(event.active.rect?.current, event.delta?.x ?? 0);
        const { pointerClientX, pointerToCenterOffsetX } = libraryDragRuntimeRef.current;

        const adjustedPointerDragCenterX =
          pointerClientX != null && pointerToCenterOffsetX != null ? pointerClientX + pointerToCenterOffsetX
          : rawPointerX != null && pointerToCenterOffsetX != null ? rawPointerX + pointerToCenterOffsetX
          : fallbackDragCenterX;

        libraryDragRuntimeRef.current = {
          ...libraryDragRuntimeRef.current,
          dragCenterX: adjustedPointerDragCenterX,
          pointerClientX: rawPointerX ?? pointerClientX,
        };
        computeAndApplyLibraryReorderProjectionWithValues(String(event.active.id), adjustedPointerDragCenterX);
        return;
      }

      if (activeData?.type !== "content" || activeData?.libraryId == null) {
        setDragOverLibraryId(null);
        resetContentDragRuntime();
        clearLibraryReorderProjection();
        return;
      }

      const overId = event.over?.id ? String(event.over.id) : null;
      const overLibraryId = parseLibraryOverId(overId, libraries);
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

  useEffect(() => {
    if (!libraryDragPreview.activeLibraryId) {
      return;
    }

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

  const isReorderingLibraries = useMemo(
    () => libraryDragPreview.activeLibraryId !== null,
    [libraryDragPreview.activeLibraryId],
  );

  return {
    dragSourceLibraryId,
    dragOverLibraryId,
    libraryDragPreview,
    isReorderingLibraries,
    contentDragRuntimeRef,
    libraryDragRuntimeRef,
    sortableItemNodesRef,
    registerItemNode,
    resetContentDragRuntime,
    updateContentDragPointer,
    updateLibraryDragPointerClientX,
    computeLibraryInsertionIndex,
    computeAndApplyLibraryReorderProjection,
    computeAndApplyLibraryReorderProjectionWithValues,
    hideLibraryDropLine,
    clearLibraryReorderProjection,
    resetLibraryReorderUi,
    isShiftPressed,
    setIsShiftPressed,
  };
};

export const useContentDragAutoScroll = (
  dragSourceLibraryId: number | null,
  isShiftPressed: boolean,
  isReorderingLibraries: boolean,
  contentDragRuntimeRef: React.MutableRefObject<ContentDragRuntime>,
  listStripRef: React.RefObject<HTMLDivElement>,
) => {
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
      const nextScrollLeft = Math.max(0, Math.min(strip.scrollLeft + autoScrollDelta, maxScrollLeft));
      if (nextScrollLeft !== strip.scrollLeft) {
        strip.scrollLeft = nextScrollLeft;
      }
    },
    [listStripRef],
  );

  useEffect(() => {
    if (dragSourceLibraryId == null || !isShiftPressed || isReorderingLibraries) {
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
        contentDragRuntimeRef.current.pointerClientY,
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
  }, [autoScrollLibraryStrip, dragSourceLibraryId, isShiftPressed, isReorderingLibraries, contentDragRuntimeRef]);
};
