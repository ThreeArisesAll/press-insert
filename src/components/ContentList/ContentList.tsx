/**
 * ContentList 主组件模块
 *
 * 本模块包含 ContentList 主组件及其所有子模块的导出。
 *
 * 模块结构：
 * - types.ts: 类型定义
 * - constants.ts: 常量定义
 * - dragUtils.ts: 拖拽工具函数
 * - contentUtils.ts: 内容渲染工具
 * - TooltipComponents.tsx: Tooltip 组件
 * - ContentItemBody.tsx: 内容项主体组件
 * - BaseContentItem.tsx: 基础内容项组件
 * - SortableContentItem.tsx: 可排序内容项组件
 * - VirtualizedContentRow.tsx: 虚拟化行组件
 * - DragOverlayItem.tsx: 拖拽覆盖层组件
 * - eventHandlers.ts: 事件处理函数
 * - ContentList.tsx: 主组件（整合所有模块）
 *
 * @module ContentList
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, type ListImperativeAPI } from 'react-window';
import { useI18n } from '../../i18n';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useDndMonitor } from '@dnd-kit/core';
import { Content } from '../../types';
import { DEFAULT_AI_ENGINE_CONFIG } from '../../types/ai';
import {
  useContentStore,
  useModalStore,
  useAppStore,
  useContentDragSelectionStore,
  useProjectedDropPlacementStore,
  useSelectionStore,
  useContentSortMode,
  useContentSortDirection,
} from '../../store';
import {
  clearContentSelectionInStores,
  extendRangeContentInStores,
  pruneSelectedContentIdsInStores,
  selectRangeContentInStores,
  selectSingleContentInStores,
  setSelectedContentIdInStores,
  toggleCtrlSelectedContentInStores,
  toggleSingleContentInStores,
} from '../../store/selectedContentSync';
import { stopGlobalKeydownDispatch, useGlobalKeydown } from '../../hooks/useGlobalKeydown';
import { useResolvedElement } from '../../hooks/useResolvedElement';
import {
  createContent,
  getContents,
  updateContentsPositions as updateContentsPositionsApi,
} from '../../api/tauri';
import { sortContentsForDisplay } from '../../utils/contentReorder';
import {
  executeContentInsert,
  executeOrderedContentInsert,
  resolveOrderedSelectionMiddleClickInsert,
} from '../../utils/insertExecution';
import { playSound } from '../../utils/sound';
import {
  resolveDeleteTargetContentIds,
  resolveInsertTargetContentIds,
  resolveMoveTargetContentIds,
} from '../../utils/moveSelection';
import { mergeRefreshedLibrariesContents } from '../../utils/libraryContentSync';
import { insertContentWithPositionShift } from '../../utils/contentPlacement';
import {
  getStarToggleActionLabel,
  orderStarToggleTargetContentIds,
  repositionContentsAfterStarToggles,
  resolveStarToggleTargetContentIds,
} from '../../utils/starToggle';

// 子组件
import { VirtualizedContentRow } from './VirtualizedContentRow';
import { TopContentIndicator, MoreContentIndicator } from '../ScrollEdgeIndicators';

// 类型
import type {
  ContentListProps,
  DragPreviewState,
  DropLineState,
  VirtualizedRowProps,
} from './types';

// 常量
import { DRAG_TEXT_ROW_HEIGHT, PAGE_JUMP_SIZE, getContentRowHeight } from './constants';

// 工具函数
import {
  getLibraryIdFromSortableId,
  getPointerClientYFromActivatorEvent,
  getPointerClientXFromActivatorEvent,
  getPointerClientYFromMoveEvent,
  getPointerClientXFromMoveEvent,
  getVirtualInsertionPlacementFromPointer,
  getAutoScrollDelta,
  getDropLineTopFromInsertionIndex,
  blurActiveElement,
} from './dragUtils';
import {
  resolveSameLibraryReorder,
  resolveSameLibraryReorderSelection,
} from '../../utils/contentReorder';
import { resolveElementSelectionScrollTop, resolveSelectionScrollRequest } from './selectionScroll';

// ============================================================
// 主组件实现
// ============================================================

/**
 * ContentList Component
 * Content list supporting same-library sorting and cross-library drag
 *
 * Hybrid mode:
 * - Drag to library tab = cross-library move (handled by LibraryDndContext)
 * - Drag to other content = same-library sorting / block reorder projection
 */
export const ContentList: React.FC<ContentListProps> = ({
  contents,
  libraryId,
  aiEngineConfig = DEFAULT_AI_ENGINE_CONFIG,
  height = 600,
  isLoading = false,
  errorMessage = null,
  showContentItemTooltip = false,
}) => {
  const { t } = useI18n();

  // ============================================================
  // Store 状态
  // ============================================================

  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const draggedSelectionContentIds = useContentDragSelectionStore(
    (state) => state.draggedContentIds
  );
  const dragSelectionSourceLibraryId = useContentDragSelectionStore(
    (state) => state.sourceLibraryId
  );
  const updateContent = useContentStore((state) => state.updateContent);
  const lastAddedContentId = useContentStore((state) => state.lastAddedContentId);
  const clearLastAddedContentId = useContentStore((state) => state.clearLastAddedContentId);
  const setLastAddedContentId = useContentStore((state) => state.setLastAddedContentId);
  const inputMode = useAppStore((state) => state.inputMode);
  const updateAppContent = useAppStore((state) => state.updateContent);
  const openEditContentModal = useModalStore((state) => state.openEditContentModal);
  const openMoveContentModal = useModalStore((state) => state.openMoveContentModal);
  const openDeleteContentModal = useModalStore((state) => state.openDeleteContentModal);
  const isAnyModalOpen = useModalStore((state) => state.isAnyModalOpen);
  const setProjectedDropPlacement = useProjectedDropPlacementStore(
    (state) => state.setProjectedDropPlacement
  );
  const clearProjectedDropPlacement = useProjectedDropPlacementStore(
    (state) => state.clearProjectedDropPlacement
  );

  // ============================================================
  // 本地状态
  // ============================================================

  const [dragPreview, setDragPreview] = useState<DragPreviewState>({
    activeSortableId: null,
    overSortableId: null,
    pointerClientY: null,
    pointerClientX: null,
  });
  const [dropLine, setDropLine] = useState<DropLineState>({
    visible: false,
    top: 0,
    blocked: false,
  });
  const [updatingStarIds, setUpdatingStarIds] = useState<Set<number>>(new Set());
  const [aiOverlayOpenSortableId, setAiOverlayOpenSortableId] = useState<string | null>(null);
  const [isAltPressed, setIsAltPressed] = useState(false);
  const orderedSelectedContentIds = useMemo(
    () => (selectionScope === 'content-list' ? selectedContentIds : []),
    [selectedContentIds, selectionScope]
  );
  const activeDragSelectionContentIds = useMemo(
    () =>
      draggedSelectionContentIds.length > 1 && dragSelectionSourceLibraryId === libraryId
        ? draggedSelectionContentIds
        : [],
    [dragSelectionSourceLibraryId, draggedSelectionContentIds, libraryId]
  );

  // ============================================================
  // AI Overlay 可见性处理
  // ============================================================

  const handleAiOverlayVisibilityChange = useCallback((sortableId: string, open: boolean) => {
    setAiOverlayOpenSortableId((previous) => {
      if (open) {
        return sortableId;
      }
      return previous === sortableId ? null : previous;
    });
  }, []);

  // ============================================================
  // 稳定的函数引用
  // ============================================================

  // Sortable rows are memoized with a custom comparator that intentionally
  // ignores callback prop identity. Middle-click insert therefore must read the
  // latest selection/input state from refs instead of assuming each row re-ran
  // with a fresh closure after every Ctrl multi-select change.
  const toggleCtrlSelectedContentInStoresRef = useRef(toggleCtrlSelectedContentInStores);
  const toggleSingleContentInStoresRef = useRef(toggleSingleContentInStores);
  const selectRangeContentInStoresRef = useRef(selectRangeContentInStores);
  const extendRangeContentInStoresRef = useRef(extendRangeContentInStores);
  const clearContentSelectionInStoresRef = useRef(clearContentSelectionInStores);
  const blurActiveElementRef = useRef(blurActiveElement);
  const inputModeRef = useRef(inputMode);
  useEffect(() => {
    toggleCtrlSelectedContentInStoresRef.current = toggleCtrlSelectedContentInStores;
    toggleSingleContentInStoresRef.current = toggleSingleContentInStores;
    selectRangeContentInStoresRef.current = selectRangeContentInStores;
    extendRangeContentInStoresRef.current = extendRangeContentInStores;
    clearContentSelectionInStoresRef.current = clearContentSelectionInStores;
    blurActiveElementRef.current = blurActiveElement;
    inputModeRef.current = inputMode;
  });

  // ============================================================
  // DropLine 隐藏
  // ============================================================

  const hideDropLine = useCallback(
    (deferClearProjection = false) => {
      setDropLine((prev) => {
        if (!prev.visible) return prev;
        return { ...prev, visible: false };
      });
      if (deferClearProjection) {
        requestAnimationFrame(() => {
          clearProjectedDropPlacement(libraryId);
        });
        return;
      }
      clearProjectedDropPlacement(libraryId);
    },
    [clearProjectedDropPlacement, libraryId]
  );

  // ============================================================
  // Alt 键状态监听
  // ============================================================

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Alt') {
        setIsAltPressed(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt') {
        setIsAltPressed(false);
      }
    };

    const handleWindowBlur = () => {
      setIsAltPressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  // ============================================================
  // 排序和索引计算
  // ============================================================

  // Sort mode
  const contentSortMode = useContentSortMode();
  const isManualSort = contentSortMode === 'manual';
  const contentSortDirection = useContentSortDirection();

  // Sorting according to the current sort mode
  const sortedContents = useMemo(
    () => sortContentsForDisplay(contents, contentSortMode, contentSortDirection),
    [contents, contentSortMode, contentSortDirection]
  );
  const sortedContentIds = useMemo(
    () => sortedContents.map((content) => content.id),
    [sortedContents]
  );

  useEffect(() => {
    pruneSelectedContentIdsInStores(
      sortedContents.map((content) => content.id),
      'content-list'
    );
  }, [sortedContents]);

  const rowHeights = useMemo(() => sortedContents.map(getContentRowHeight), [sortedContents]);

  const insertionOffsets = useMemo(() => {
    const offsets = new Array<number>(rowHeights.length + 1);
    offsets[0] = 0;
    for (let index = 0; index < rowHeights.length; index += 1) {
      offsets[index + 1] = offsets[index] + rowHeights[index];
    }
    return offsets;
  }, [rowHeights]);

  // Generate sortable ID list
  const sortableIds = useMemo(
    () => sortedContents.map((content) => `${content.id}-${libraryId}`),
    [libraryId, sortedContents]
  );

  const sortableIdToIndex = useMemo(() => {
    const map = new Map<string, number>();
    sortableIds.forEach((id, index) => {
      map.set(id, index);
    });
    return map;
  }, [sortableIds]);
  const contentIdToSortedIndex = useMemo(() => {
    const map = new Map<number, number>();
    sortedContents.forEach((content, index) => {
      map.set(content.id, index);
    });
    return map;
  }, [sortedContents]);

  // ============================================================
  // DnD Monitor
  // ============================================================

  const dragPreviewRef = useRef(dragPreview);
  useEffect(() => {
    dragPreviewRef.current = dragPreview;
  }, [dragPreview]);

  useDndMonitor({
    onDragStart: (event) => {
      const activeData = event.active.data.current as
        | { type?: string; libraryId?: number }
        | undefined;
      if (activeData?.type !== 'content') {
        setDragPreview({
          activeSortableId: null,
          overSortableId: null,
          pointerClientY: null,
          pointerClientX: null,
        });
        hideDropLine();
        return;
      }

      const activeSortableId = String(event.active.id);
      const pointerClientY = getPointerClientYFromActivatorEvent(event.activatorEvent);
      const pointerClientX = getPointerClientXFromActivatorEvent(event.activatorEvent);
      setDragPreview({ activeSortableId, overSortableId: null, pointerClientY, pointerClientX });
      hideDropLine();
    },
    onDragMove: (event) => {
      const activeData = event.active.data.current as { type?: string } | undefined;
      if (activeData?.type !== 'content') return;

      const activeSortableId = String(event.active.id);
      const overId = event.over?.id ? String(event.over.id) : null;
      const pointerClientY = getPointerClientYFromMoveEvent(event.activatorEvent, event.delta?.y);
      const pointerClientX = getPointerClientXFromMoveEvent(event.activatorEvent, event.delta?.x);
      const isSameLibraryContentTarget =
        overId !== null && overId.includes('-') && overId.endsWith(`-${libraryId}`);
      const nextOverSortableId =
        isSameLibraryContentTarget && overId !== activeSortableId ? overId : null;

      setDragPreview((prev) => {
        if (
          prev.activeSortableId === activeSortableId &&
          prev.overSortableId === nextOverSortableId &&
          prev.pointerClientY === pointerClientY &&
          prev.pointerClientX === pointerClientX
        ) {
          return prev;
        }
        return {
          activeSortableId,
          overSortableId: nextOverSortableId,
          pointerClientY,
          pointerClientX,
        };
      });
    },
    onDragEnd: () => {
      setDragPreview({
        activeSortableId: null,
        overSortableId: null,
        pointerClientY: null,
        pointerClientX: null,
      });
      hideDropLine(true);
    },
    onDragCancel: () => {
      setDragPreview({
        activeSortableId: null,
        overSortableId: null,
        pointerClientY: null,
        pointerClientX: null,
      });
      hideDropLine(true);
    },
  });

  // ============================================================
  // 拖拽指针位置更新
  // ============================================================

  const updateDragPointerPosition = useCallback((clientX: number, clientY: number) => {
    if (Number.isNaN(clientX) || Number.isNaN(clientY)) {
      return;
    }
    setDragPreview((prev) => {
      if (!prev.activeSortableId) {
        return prev;
      }
      if (
        prev.pointerClientX != null &&
        prev.pointerClientY != null &&
        Math.abs(prev.pointerClientX - clientX) < 0.5 &&
        Math.abs(prev.pointerClientY - clientY) < 0.5
      ) {
        return prev;
      }
      return { ...prev, pointerClientX: clientX, pointerClientY: clientY };
    });
  }, []);

  useEffect(() => {
    if (!dragPreview.activeSortableId) return;

    const handlePointerMove = (event: PointerEvent) => {
      updateDragPointerPosition(event.clientX, event.clientY);
    };
    const handleMouseMove = (event: MouseEvent) => {
      updateDragPointerPosition(event.clientX, event.clientY);
    };
    const handleTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0] || event.changedTouches[0];
      if (!touch) return;
      updateDragPointerPosition(touch.clientX, touch.clientY);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('touchmove', handleTouchMove);
    };
  }, [dragPreview.activeSortableId, updateDragPointerPosition]);

  // Reset the auto-scroll direction tracking whenever the active drag ends so
  // the next drag does not inherit the previous drag's last direction. The
  // reset lives in the effect body (not the cleanup callback) because the
  // cleanup runs on every re-render and would clobber the in-flight counters.
  // Also cancel any in-flight synthetic scroll dispatch so it cannot fire
  // on a stale element after the drag has ended.
  useEffect(() => {
    if (!dragPreview.activeSortableId) {
      autoScrollDirectionRef.current.lastNonZeroDirection = 0;
      autoScrollDirectionRef.current.framesSinceReversal = 0;
      if (pendingAutoScrollDispatchRef.current !== null) {
        cancelAnimationFrame(pendingAutoScrollDispatchRef.current);
        pendingAutoScrollDispatchRef.current = null;
      }
    }
  }, [dragPreview.activeSortableId]);

  // ============================================================
  // 键盘导航
  // ============================================================

  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Don't handle if list is empty
      if (sortedContents.length === 0) return;
      if (isAnyModalOpen()) return;

      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditableTarget) {
        return;
      }

      const currentSelectedContentId = useContentStore.getState().selectedContentId;
      const currentFocusContentId = useAppStore.getState().focusContentId;
      const currentIndex =
        currentSelectedContentId !== null
          ? (contentIdToSortedIndex.get(currentSelectedContentId) ?? -1)
          : -1;

      switch (event.key) {
        case 'ArrowUp':
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            // Shift+ArrowUp: extend range from anchor upward
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null
                ? (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
                : currentIndex;
            if (anchorContentId === null || focusIndex === -1) {
              // No anchor or focus, just select last item
              const lastContent = sortedContents[sortedContents.length - 1];
              selectSingleContentInStores(lastContent.id, 'content-list');
              useAppStore.getState().setFocusContentId(lastContent.id);
            } else {
              const prevIndex = (focusIndex - 1 + sortedContents.length) % sortedContents.length;
              const prevContent = sortedContents[prevIndex];
              selectRangeContentInStores(prevContent.id, sortedContentIds, 'content-list');
              useAppStore.getState().setFocusContentId(prevContent.id);
            }
          } else if (currentIndex === -1) {
            // No selection, select last
            const lastContent = sortedContents[sortedContents.length - 1];
            selectSingleContentInStores(lastContent.id, 'content-list');
            useAppStore.getState().setFocusContentId(lastContent.id);
          } else {
            // Wrap around at the top boundary.
            const prevIndex = (currentIndex - 1 + sortedContents.length) % sortedContents.length;
            const prevContent = sortedContents[prevIndex];
            selectSingleContentInStores(prevContent.id, 'content-list');
            useAppStore.getState().setFocusContentId(prevContent.id);
          }
          break;
        case 'ArrowDown':
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            // Shift+ArrowDown: extend range from anchor downward
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null
                ? (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
                : currentIndex;
            if (anchorContentId === null || focusIndex === -1) {
              // No anchor or focus, just select first item
              const firstContent = sortedContents[0];
              selectSingleContentInStores(firstContent.id, 'content-list');
              useAppStore.getState().setFocusContentId(firstContent.id);
            } else {
              const nextIndex = (focusIndex + 1) % sortedContents.length;
              const nextContent = sortedContents[nextIndex];
              selectRangeContentInStores(nextContent.id, sortedContentIds, 'content-list');
              useAppStore.getState().setFocusContentId(nextContent.id);
            }
          } else if (currentIndex === -1) {
            // No selection, select first
            const firstContent = sortedContents[0];
            selectSingleContentInStores(firstContent.id, 'content-list');
            useAppStore.getState().setFocusContentId(firstContent.id);
          } else {
            // Wrap around at the bottom boundary.
            const nextIndex = (currentIndex + 1) % sortedContents.length;
            const nextContent = sortedContents[nextIndex];
            selectSingleContentInStores(nextContent.id, 'content-list');
            useAppStore.getState().setFocusContentId(nextContent.id);
          }
          break;
        case 'Home':
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            if (anchorContentId !== null) {
              selectRangeContentInStores(sortedContents[0].id, sortedContentIds, 'content-list');
              useAppStore.getState().setFocusContentId(sortedContents[0].id);
            } else {
              selectSingleContentInStores(sortedContents[0].id, 'content-list');
              useAppStore.getState().setFocusContentId(sortedContents[0].id);
            }
          } else {
            selectSingleContentInStores(sortedContents[0].id, 'content-list');
            useAppStore.getState().setFocusContentId(sortedContents[0].id);
          }
          break;
        case 'End':
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            if (anchorContentId !== null) {
              selectRangeContentInStores(
                sortedContents[sortedContents.length - 1].id,
                sortedContentIds,
                'content-list'
              );
              useAppStore
                .getState()
                .setFocusContentId(sortedContents[sortedContents.length - 1].id);
            } else {
              selectSingleContentInStores(
                sortedContents[sortedContents.length - 1].id,
                'content-list'
              );
              useAppStore
                .getState()
                .setFocusContentId(sortedContents[sortedContents.length - 1].id);
            }
          } else {
            selectSingleContentInStores(
              sortedContents[sortedContents.length - 1].id,
              'content-list'
            );
            useAppStore.getState().setFocusContentId(sortedContents[sortedContents.length - 1].id);
          }
          break;
        case 'PageUp': {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null
                ? (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
                : currentIndex;
            if (anchorContentId !== null && focusIndex !== -1) {
              const nextIndex = Math.max(0, focusIndex - PAGE_JUMP_SIZE);
              selectRangeContentInStores(
                sortedContents[nextIndex].id,
                sortedContentIds,
                'content-list'
              );
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            } else {
              const nextIndex =
                currentIndex === -1 ? 0 : Math.max(0, currentIndex - PAGE_JUMP_SIZE);
              selectSingleContentInStores(sortedContents[nextIndex].id, 'content-list');
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            }
          } else {
            const nextIndex = currentIndex === -1 ? 0 : Math.max(0, currentIndex - PAGE_JUMP_SIZE);
            selectSingleContentInStores(sortedContents[nextIndex].id, 'content-list');
            useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
          }
          break;
        }
        case 'PageDown': {
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (event.shiftKey) {
            const anchorContentId = currentSelectedContentId;
            const focusIndex =
              currentFocusContentId !== null
                ? (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex)
                : currentIndex;
            if (anchorContentId !== null && focusIndex !== -1) {
              const nextIndex = Math.min(sortedContents.length - 1, focusIndex + PAGE_JUMP_SIZE);
              selectRangeContentInStores(
                sortedContents[nextIndex].id,
                sortedContentIds,
                'content-list'
              );
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            } else {
              const nextIndex =
                currentIndex === -1
                  ? Math.min(sortedContents.length - 1, PAGE_JUMP_SIZE - 1)
                  : Math.min(sortedContents.length - 1, currentIndex + PAGE_JUMP_SIZE);
              selectSingleContentInStores(sortedContents[nextIndex].id, 'content-list');
              useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
            }
          } else {
            const nextIndex =
              currentIndex === -1
                ? Math.min(sortedContents.length - 1, PAGE_JUMP_SIZE - 1)
                : Math.min(sortedContents.length - 1, currentIndex + PAGE_JUMP_SIZE);
            selectSingleContentInStores(sortedContents[nextIndex].id, 'content-list');
            useAppStore.getState().setFocusContentId(sortedContents[nextIndex].id);
          }
          break;
        }
        // Enter key removed - no longer triggers edit, handled by InsertWindow for quick insert
        case 'Delete':
          event.preventDefault();
          stopGlobalKeydownDispatch(event);
          if (currentSelectedContentId !== null) {
            const {
              selectedContentIds: latestSelectedContentIds,
              selectionScope: latestSelectionScope,
            } = useSelectionStore.getState();
            openDeleteContentModal(
              currentSelectedContentId,
              resolveDeleteTargetContentIds(
                currentSelectedContentId,
                latestSelectionScope === 'content-list' ? latestSelectedContentIds : []
              )
            );
          }
          break;
      }
    },
    [
      sortedContents,
      sortedContentIds,
      isAnyModalOpen,
      contentIdToSortedIndex,
      openDeleteContentModal,
    ]
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 20 });

  // ============================================================
  // 滚动容器引用
  // ============================================================

  const listRef = useRef<ListImperativeAPI | null>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollContainer = useResolvedElement(
    useCallback(() => {
      const element = listRef.current?.element ?? null;
      return element?.isConnected ? element : null;
    }, []),
    [libraryId, sortedContents.length, isManualSort],
    { clearOnChange: libraryId }
  );
  const selectionScrollFrameRef = useRef<number | null>(null);
  const selectionScrollProgressFrameRef = useRef<number | null>(null);
  const pendingSelectionScrollRef = useRef<{ contentId: number; index: number } | null>(null);
  const renderedRowRangeRef = useRef({
    visibleStartIndex: -1,
    visibleStopIndex: -1,
    overscanStartIndex: -1,
    overscanStopIndex: -1,
  });

  // Tracks the last non-zero auto-scroll direction and how many frames have
  // elapsed since the user reversed that direction. Used to dampen the first
  // few frames after a reversal so macOS WebKit's residual momentum does not
  // cancel the programed scrollTop update and push the drop line out of
  // alignment. Reset to the zero state when the active drag ends.
  const autoScrollDirectionRef = useRef<{
    lastNonZeroDirection: -1 | 0 | 1;
    framesSinceReversal: number;
  }>({ lastNonZeroDirection: 0, framesSinceReversal: 0 });
  // Tracks a pending synthetic scroll event dispatch from the auto-scroll
  // write path. We cancel it on drag end so the dispatch never lands on a
  // stale element after the user releases the drag.
  const pendingAutoScrollDispatchRef = useRef<number | null>(null);
  const resolveActiveScrollContainer = useCallback(() => {
    if (scrollContainer?.isConnected) return scrollContainer;
    const listElement = listRef.current?.element ?? null;
    return listElement?.isConnected ? listElement : null;
  }, [scrollContainer]);

  const cancelPendingSelectionScrollCorrection = useCallback(() => {
    if (selectionScrollFrameRef.current !== null) {
      cancelAnimationFrame(selectionScrollFrameRef.current);
      selectionScrollFrameRef.current = null;
    }
  }, []);

  const cancelPendingSelectionScrollProgressCheck = useCallback(() => {
    if (selectionScrollProgressFrameRef.current !== null) {
      cancelAnimationFrame(selectionScrollProgressFrameRef.current);
      selectionScrollProgressFrameRef.current = null;
    }
  }, []);

  const reconcileRenderedSelectionVisibility = useCallback(
    (contentId: number): 'missing' | 'visible' | 'scrolled' => {
      const activeScrollContainer = resolveActiveScrollContainer();
      if (!activeScrollContainer) {
        return 'missing';
      }

      const selectedRow = activeScrollContainer.querySelector<HTMLElement>(
        `[data-content-id="${contentId}"]`
      );
      if (!selectedRow) {
        return 'missing';
      }

      const rowRect = selectedRow.getBoundingClientRect();
      const containerRect = activeScrollContainer.getBoundingClientRect();
      const viewportHeight = activeScrollContainer.clientHeight || containerRect.height;
      if (rowRect.height <= 0 || viewportHeight <= 0) {
        return 'missing';
      }

      const nextScrollTop = resolveElementSelectionScrollTop({
        rowElement: selectedRow,
        scrollContainer: activeScrollContainer,
      });

      if (nextScrollTop === null) {
        return 'visible';
      }

      if (Math.abs(activeScrollContainer.scrollTop - nextScrollTop) < 0.5) {
        return 'visible';
      }

      if (typeof activeScrollContainer.scrollTo === 'function') {
        activeScrollContainer.scrollTo({ top: nextScrollTop, behavior: 'smooth' });
      } else {
        activeScrollContainer.scrollTop = nextScrollTop;
      }

      return 'scrolled';
    },
    [resolveActiveScrollContainer]
  );

  const scheduleSelectionVisibilityCorrection = useCallback(
    (contentId: number) => {
      cancelPendingSelectionScrollCorrection();

      let attempts = 0;
      const maxAttempts = 4;

      const runCorrection = () => {
        selectionScrollFrameRef.current = null;

        const result = reconcileRenderedSelectionVisibility(contentId);
        if (result !== 'missing') {
          return;
        }

        if (attempts >= maxAttempts) {
          return;
        }

        attempts += 1;
        selectionScrollFrameRef.current = requestAnimationFrame(runCorrection);
      };

      selectionScrollFrameRef.current = requestAnimationFrame(runCorrection);
    },
    [cancelPendingSelectionScrollCorrection, reconcileRenderedSelectionVisibility]
  );

  const resolveMissingSelectionRenderAlign = useCallback(
    (index: number): 'auto' | 'start' | 'end' => {
      const { visibleStartIndex, visibleStopIndex, overscanStartIndex, overscanStopIndex } =
        renderedRowRangeRef.current;

      if (visibleStartIndex < 0 || visibleStopIndex < 0) {
        return 'auto';
      }

      if (index < overscanStartIndex) {
        return 'start';
      }

      if (index > overscanStopIndex) {
        return 'end';
      }

      return 'auto';
    },
    []
  );

  const requestSelectionRowRender = useCallback(
    (contentId: number, index: number) => {
      const activeScrollContainer = resolveActiveScrollContainer();
      const scrollRequest = resolveSelectionScrollRequest({
        index,
        insertionOffsets,
        viewportHeight: activeScrollContainer?.clientHeight ?? height,
        viewportTop: activeScrollContainer?.scrollTop ?? 0,
      });
      const align = scrollRequest?.align ?? resolveMissingSelectionRenderAlign(index);

      listRef.current?.scrollToRow({ index, align, behavior: 'auto' });

      scheduleSelectionVisibilityCorrection(contentId);
    },
    [
      height,
      insertionOffsets,
      resolveActiveScrollContainer,
      resolveMissingSelectionRenderAlign,
      scheduleSelectionVisibilityCorrection,
    ]
  );

  const handleRowsRendered = useCallback(
    (
      visibleRows: { startIndex: number; stopIndex: number },
      allRows: { startIndex: number; stopIndex: number }
    ) => {
      renderedRowRangeRef.current = {
        visibleStartIndex: visibleRows.startIndex,
        visibleStopIndex: visibleRows.stopIndex,
        overscanStartIndex: allRows.startIndex,
        overscanStopIndex: allRows.stopIndex,
      };

      const pendingSelectionScroll = pendingSelectionScrollRef.current;
      if (!pendingSelectionScroll) {
        return;
      }

      if (
        pendingSelectionScroll.index < allRows.startIndex ||
        pendingSelectionScroll.index > allRows.stopIndex
      ) {
        requestSelectionRowRender(pendingSelectionScroll.contentId, pendingSelectionScroll.index);
        return;
      }

      const result = reconcileRenderedSelectionVisibility(pendingSelectionScroll.contentId);
      if (result === 'visible') {
        pendingSelectionScrollRef.current = null;
        cancelPendingSelectionScrollCorrection();
        return;
      }

      if (result === 'scrolled') {
        scheduleSelectionVisibilityCorrection(pendingSelectionScroll.contentId);
        return;
      }

      scheduleSelectionVisibilityCorrection(pendingSelectionScroll.contentId);
    },
    [
      cancelPendingSelectionScrollCorrection,
      requestSelectionRowRender,
      reconcileRenderedSelectionVisibility,
      scheduleSelectionVisibilityCorrection,
    ]
  );

  useEffect(() => {
    return () => {
      clearLastAddedContentId();
    };
  }, [libraryId, clearLastAddedContentId]);

  useEffect(() => {
    return () => {
      cancelPendingSelectionScrollCorrection();
      cancelPendingSelectionScrollProgressCheck();
    };
  }, [cancelPendingSelectionScrollCorrection, cancelPendingSelectionScrollProgressCheck]);

  // ============================================================
  // DropLine 计算
  // ============================================================

  const computeAndApplyDropLine = useCallback(() => {
    const currentDragPreview = dragPreviewRef.current;
    const activeSortableId = currentDragPreview.activeSortableId;
    if (!activeSortableId) {
      hideDropLine();
      return;
    }

    if (isAltPressed) {
      hideDropLine();
      return;
    }

    const currentScrollContainer = resolveActiveScrollContainer();
    const container = listContainerRef.current;
    if (!currentScrollContainer || !container) {
      return;
    }

    const pointerClientY = currentDragPreview.pointerClientY;
    let scrollContainerRect = currentScrollContainer.getBoundingClientRect();
    const directionState = autoScrollDirectionRef.current;
    const autoScrollDelta = getAutoScrollDelta(pointerClientY, scrollContainerRect, directionState);
    let autoScrollApplied = false;
    if (autoScrollDelta !== 0) {
      const maxScrollTop = Math.max(
        0,
        currentScrollContainer.scrollHeight - currentScrollContainer.clientHeight
      );
      const nextScrollTop = Math.max(
        0,
        Math.min(currentScrollContainer.scrollTop + autoScrollDelta, maxScrollTop)
      );
      if (nextScrollTop !== currentScrollContainer.scrollTop) {
        // Use scrollTo({ behavior: 'auto' }) instead of assigning scrollTop
        // directly so macOS WebKit applies the change synchronously and
        // synchronously updates the cached layout. This is what keeps the
        // post-scroll getBoundingClientRect() (used to place the drop line)
        // consistent with the value we just wrote.
        if (typeof currentScrollContainer.scrollTo === 'function') {
          currentScrollContainer.scrollTo({ top: nextScrollTop, behavior: 'auto' });
        } else {
          currentScrollContainer.scrollTop = nextScrollTop;
        }
        // Force a layout flush so that reading offsetHeight (or any layout
        // property) below returns a value that already reflects the new
        // scrollTop. Chromium will usually flush on its own; WebKit will not.
        void currentScrollContainer.offsetHeight;
        // Dispatch a synthetic scroll event so react-window re-evaluates the
        // rendered window. WebKit merges/throttles back-to-back scroll
        // notifications, which is why the virtual list can lag the cursor on
        // macOS during rapid auto-scroll direction changes. We schedule the
        // dispatch through rAF so the listener (which re-runs
        // computeAndApplyDropLine) does not fire synchronously from within
        // the auto-scroll write and re-enter the auto-scroll branch. The
        // frame id is tracked so we can cancel the dispatch on drag end
        // before it lands on a stale element.
        if (pendingAutoScrollDispatchRef.current !== null) {
          cancelAnimationFrame(pendingAutoScrollDispatchRef.current);
        }
        pendingAutoScrollDispatchRef.current = requestAnimationFrame(() => {
          pendingAutoScrollDispatchRef.current = null;
          currentScrollContainer.dispatchEvent(new Event('scroll'));
        });
        // Re-read the rect AFTER the scroll write so the drop line placement
        // uses a layout that already accounts for the new scrollTop, instead
        // of the stale rect captured before the write.
        scrollContainerRect = currentScrollContainer.getBoundingClientRect();
        autoScrollApplied = true;
      }
    }

    if (autoScrollApplied) {
      const sign: -1 | 1 = autoScrollDelta > 0 ? 1 : -1;
      directionState.framesSinceReversal = 0;
      directionState.lastNonZeroDirection = sign;
    } else {
      directionState.framesSinceReversal += 1;
    }

    const activeIndex = sortableIdToIndex.get(activeSortableId);
    if (activeIndex == null) {
      hideDropLine();
      return;
    }

    const activeContent = sortedContents[activeIndex];
    if (!activeContent) {
      hideDropLine();
      return;
    }

    const reorderSelection = resolveSameLibraryReorderSelection(
      sortedContents,
      activeContent.id,
      orderedSelectedContentIdsRef.current
    );
    if (!reorderSelection) {
      hideDropLine();
      return;
    }

    const draggedIndices = reorderSelection.draggedContentIds
      .map((contentId) => contentIdToSortedIndex.get(contentId))
      .filter((index): index is number => index != null)
      .sort((a, b) => a - b);
    if (draggedIndices.length === 0) {
      hideDropLine();
      return;
    }

    const lastDraggedIndex = draggedIndices[draggedIndices.length - 1]!;
    const draggedIndexSet = new Set(draggedIndices);

    const insertionPlacementFromPointer = getVirtualInsertionPlacementFromPointer(
      pointerClientY,
      scrollContainerRect,
      currentScrollContainer.scrollTop,
      insertionOffsets
    );

    let insertionIndex = insertionPlacementFromPointer?.insertionIndex ?? null;
    if (insertionIndex == null) {
      const overSortableId = currentDragPreview.overSortableId;
      const overIndex = overSortableId ? sortableIdToIndex.get(overSortableId) : null;
      if (
        overIndex != null &&
        overSortableId !== activeSortableId &&
        !draggedIndexSet.has(overIndex)
      ) {
        insertionIndex = overIndex > lastDraggedIndex ? overIndex + 1 : overIndex;
      }
    }

    if (insertionIndex == null) {
      hideDropLine();
      return;
    }

    const clampedInsertionIndex = Math.max(0, Math.min(insertionIndex, sortedContents.length));
    const reorderResolution = resolveSameLibraryReorder(
      sortedContents,
      activeContent.id,
      orderedSelectedContentIdsRef.current,
      clampedInsertionIndex
    );
    if (!reorderResolution) {
      hideDropLine();
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const scrollContainerOffsetTop = scrollContainerRect.top - containerRect.top;
    const top =
      getDropLineTopFromInsertionIndex(
        reorderResolution.projectedInsertionIndex,
        insertionOffsets,
        currentScrollContainer
      ) + scrollContainerOffsetTop;

    setProjectedDropPlacement(libraryId, {
      activeSortableId,
      insertionIndex: reorderResolution.projectedInsertionIndex,
    });

    setDropLine((prev) => {
      if (
        prev.visible &&
        prev.blocked === reorderResolution.blocked &&
        Math.abs(prev.top - top) < 0.5
      ) {
        return prev;
      }
      return { visible: true, top, blocked: reorderResolution.blocked };
    });
  }, [
    clearProjectedDropPlacement,
    contentIdToSortedIndex,
    hideDropLine,
    libraryId,
    resolveActiveScrollContainer,
    setProjectedDropPlacement,
    sortableIdToIndex,
    insertionOffsets,
    sortedContents,
    isAltPressed,
  ]);

  // Monitor drag preview and update drop line position
  // Note: We use specific dragPreview properties in dependencies (not the entire object)
  // to avoid excessive re-renders. computeAndApplyDropLine uses dragPreviewRef internally
  // to get the latest values without needing them in the dependency array.
  useEffect(() => {
    if (!dragPreview.activeSortableId) {
      return;
    }

    const activeLibraryId = getLibraryIdFromSortableId(dragPreview.activeSortableId);
    if (activeLibraryId !== libraryId) {
      hideDropLine();
      return;
    }

    computeAndApplyDropLine();

    let frameId = 0;
    let cancelled = false;

    const updateFrame = () => {
      if (cancelled) {
        return;
      }
      computeAndApplyDropLine();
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
    dragPreview.activeSortableId,
    dragPreview.overSortableId,
    dragPreview.pointerClientY,
    computeAndApplyDropLine,
    hideDropLine,
    libraryId,
  ]);

  useEffect(() => {
    if (!dragPreview.activeSortableId) {
      return;
    }
    const activeLibraryId = getLibraryIdFromSortableId(dragPreview.activeSortableId);
    if (activeLibraryId !== libraryId) {
      return;
    }

    const currentScrollContainer = resolveActiveScrollContainer();
    if (!currentScrollContainer) {
      return;
    }

    const handleScroll = () => {
      computeAndApplyDropLine();
    };

    currentScrollContainer.addEventListener('scroll', handleScroll, { passive: true });
    return () => currentScrollContainer.removeEventListener('scroll', handleScroll);
  }, [
    dragPreview.activeSortableId,
    computeAndApplyDropLine,
    libraryId,
    resolveActiveScrollContainer,
  ]);

  useEffect(() => {
    const activeScrollContainer = resolveActiveScrollContainer();
    if (!activeScrollContainer || selectedContentId === null) {
      cancelPendingSelectionScrollProgressCheck();
      return;
    }

    const handleScroll = () => {
      if (!pendingSelectionScrollRef.current) {
        return;
      }

      if (selectionScrollProgressFrameRef.current !== null) {
        return;
      }

      selectionScrollProgressFrameRef.current = requestAnimationFrame(() => {
        selectionScrollProgressFrameRef.current = null;

        const pendingSelectionScroll = pendingSelectionScrollRef.current;
        if (!pendingSelectionScroll) {
          return;
        }

        const result = reconcileRenderedSelectionVisibility(pendingSelectionScroll.contentId);
        if (result === 'visible') {
          pendingSelectionScrollRef.current = null;
          cancelPendingSelectionScrollCorrection();
          return;
        }

        if (result === 'missing') {
          requestSelectionRowRender(pendingSelectionScroll.contentId, pendingSelectionScroll.index);
        }
      });
    };

    activeScrollContainer.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      activeScrollContainer.removeEventListener('scroll', handleScroll);
      cancelPendingSelectionScrollProgressCheck();
    };
  }, [
    cancelPendingSelectionScrollCorrection,
    cancelPendingSelectionScrollProgressCheck,
    requestSelectionRowRender,
    reconcileRenderedSelectionVisibility,
    resolveActiveScrollContainer,
    scheduleSelectionVisibilityCorrection,
    selectedContentId,
  ]);

  // Keep the selected row visible without re-scrolling rows that are already fully in view.
  useEffect(() => {
    cancelPendingSelectionScrollCorrection();
    cancelPendingSelectionScrollProgressCheck();

    if (selectedContentId === null) {
      pendingSelectionScrollRef.current = null;
      return;
    }

    const selectedIndex = contentIdToSortedIndex.get(selectedContentId) ?? -1;
    if (selectedIndex === -1) {
      pendingSelectionScrollRef.current = null;
      return;
    }

    pendingSelectionScrollRef.current = { contentId: selectedContentId, index: selectedIndex };

    const renderedSelectionVisibility = reconcileRenderedSelectionVisibility(selectedContentId);
    if (renderedSelectionVisibility !== 'missing') {
      if (renderedSelectionVisibility === 'visible') {
        pendingSelectionScrollRef.current = null;
      }
      return;
    }

    const activeScrollContainer = resolveActiveScrollContainer();
    const scrollRequest = resolveSelectionScrollRequest({
      index: selectedIndex,
      insertionOffsets,
      viewportHeight: activeScrollContainer?.clientHeight ?? height,
      viewportTop: activeScrollContainer?.scrollTop ?? 0,
    });
    const missingSelectionRenderAlign = resolveMissingSelectionRenderAlign(selectedIndex);

    if (!scrollRequest) {
      if (missingSelectionRenderAlign !== 'auto') {
        requestSelectionRowRender(selectedContentId, selectedIndex);
        return;
      }

      scheduleSelectionVisibilityCorrection(selectedContentId);
      return;
    }

    listRef.current?.scrollToRow({
      index: selectedIndex,
      align: scrollRequest.align,
      behavior: 'auto',
    });

    scheduleSelectionVisibilityCorrection(selectedContentId);
  }, [
    cancelPendingSelectionScrollCorrection,
    cancelPendingSelectionScrollProgressCheck,
    contentIdToSortedIndex,
    height,
    insertionOffsets,
    reconcileRenderedSelectionVisibility,
    resolveActiveScrollContainer,
    resolveMissingSelectionRenderAlign,
    scheduleSelectionVisibilityCorrection,
    selectedContentId,
  ]);

  useEffect(() => {
    if (lastAddedContentId === null) return;

    const index = contentIdToSortedIndex.get(lastAddedContentId) ?? -1;
    if (index === -1) return;

    listRef.current?.scrollToRow({ index, align: 'start' });

    clearLastAddedContentId();
  }, [lastAddedContentId, contentIdToSortedIndex, clearLastAddedContentId]);

  // ============================================================
  // 选择处理
  // ============================================================

  const handleSelect = useCallback((contentId: number, event: React.MouseEvent<HTMLDivElement>) => {
    const rowElement = event.currentTarget;
    if (rowElement.getAttribute('data-suppress-next-row-click') === 'true') {
      rowElement.removeAttribute('data-suppress-next-row-click');
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    let nextSelectedContentIds: number[];
    const isCtrl = event.ctrlKey || event.metaKey;
    const isShift = event.shiftKey;

    if (isShift && isCtrl) {
      // Shift+Ctrl/Cmd: extend range (append to existing selection)
      nextSelectedContentIds = extendRangeContentInStoresRef.current(
        contentId,
        sortedContentIdsRef.current,
        'content-list'
      );
    } else if (isShift) {
      // Shift: range select from anchor to clicked item
      nextSelectedContentIds = selectRangeContentInStoresRef.current(
        contentId,
        sortedContentIdsRef.current,
        'content-list'
      );
    } else if (isCtrl) {
      nextSelectedContentIds = toggleCtrlSelectedContentInStoresRef.current(
        contentId,
        'content-list'
      );
    } else {
      nextSelectedContentIds = toggleSingleContentInStoresRef.current(contentId, 'content-list');
    }

    const nextSelectedContentId = nextSelectedContentIds[nextSelectedContentIds.length - 1] ?? null;
    useAppStore.getState().setFocusContentId(contentId);
    if (nextSelectedContentId === null) {
      blurActiveElementRef.current();
    }
  }, []);

  // Click blank area: clear selected content and focus
  const handleListBackgroundMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (!e.currentTarget.contains(target)) return;
    if (target.closest('[data-content-id]')) return;
    if (target.closest('[data-content-context-menu="true"]')) return;

    clearContentSelectionInStoresRef.current();
    blurActiveElementRef.current();
  }, []);

  // ============================================================
  // O(1) content lookup for action handlers
  // ============================================================

  const contentById = useMemo(() => {
    const map = new Map<number, Content>();
    for (const content of contents) {
      map.set(content.id, content);
    }
    return map;
  }, [contents]);
  const contentByIdRef = useRef(contentById);
  const orderedSelectedContentIdsRef = useRef(orderedSelectedContentIds);
  const sortedContentIdsRef = useRef(sortedContentIds);
  useEffect(() => {
    contentByIdRef.current = contentById;
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    sortedContentIdsRef.current = sortedContentIds;
  }, [contentById, orderedSelectedContentIds, sortedContentIds]);

  // ============================================================
  // Star 切换处理
  // ============================================================

  const resolveStarActionLabel = useCallback(
    (contentIds: number[]) => {
      const targetContents = contentIds
        .map((id) => contentById.get(id))
        .filter((content): content is Content => Boolean(content));

      return getStarToggleActionLabel(targetContents, t);
    },
    [contentById, t]
  );

  const handleToggleStar = useCallback(
    async (contentId: number, e: React.MouseEvent, contentIds?: number[]) => {
      e.stopPropagation();

      const targetContentIds = orderStarToggleTargetContentIds(
        contentIds?.length
          ? [...contentIds]
          : resolveStarToggleTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
        sortedContentIdsRef.current
      );

      let shouldProceed = false;
      setUpdatingStarIds((previous) => {
        if (targetContentIds.some((id) => previous.has(id))) {
          return previous;
        }
        const next = new Set(previous);
        targetContentIds.forEach((id) => next.add(id));
        shouldProceed = true;
        return next;
      });

      if (!shouldProceed) {
        return;
      }

      const appState = useAppStore.getState();
      const currentContents = appState.contents;
      const currentContentById = new Map(currentContents.map((content) => [content.id, content]));
      const targetContents = targetContentIds
        .map((id) => currentContentById.get(id))
        .filter((content): content is Content => Boolean(content));

      if (targetContents.length === 0) {
        setUpdatingStarIds((previous) => {
          const next = new Set(previous);
          targetContentIds.forEach((id) => next.delete(id));
          return next;
        });
        return;
      }

      const refreshAffectedLibraries = async (libraryIds: number[]) => {
        if (libraryIds.length === 0) {
          return false;
        }

        try {
          let refreshedAppContents = useAppStore.getState().contents;
          for (const affectedLibraryId of libraryIds) {
            const refreshedContents = await getContents(affectedLibraryId);
            refreshedAppContents = mergeRefreshedLibrariesContents(
              refreshedAppContents,
              refreshedContents
            );
          }
          useAppStore.getState().setContents(refreshedAppContents);
          return true;
        } catch (refreshError) {
          console.error('Failed to recover libraries after star reorder failure:', refreshError);
          return false;
        }
      };

      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const updatedContents: Content[] = [];

        for (const targetContent of targetContents) {
          const updated = await invoke<Content>('update_content_starred', {
            input: { id: targetContent.id, is_starred: !targetContent.is_starred },
          });
          updatedContents.push(updated);
        }

        const nextContents = repositionContentsAfterStarToggles(
          currentContents,
          updatedContents,
          targetContents.map((content) => content.id)
        );
        const affectedLibraryIds = [
          ...new Set(updatedContents.map((content) => content.library_id)),
        ];
        const changedPositionsByLibrary = new Map<
          number,
          Array<{ id: number; position: number }>
        >();

        for (const affectedLibraryId of affectedLibraryIds) {
          const currentLibraryContents = currentContents.filter(
            (item) => item.library_id === affectedLibraryId
          );
          const currentPositionById = new Map(
            currentLibraryContents.map((item) => [item.id, item.position])
          );
          const nextLibraryContents = nextContents.filter(
            (item) => item.library_id === affectedLibraryId
          );
          const changedPositions = nextLibraryContents
            .filter((item) => currentPositionById.get(item.id) !== item.position)
            .map((item) => ({ id: item.id, position: item.position }));

          if (changedPositions.length > 0) {
            changedPositionsByLibrary.set(affectedLibraryId, changedPositions);
          }
        }

        appState.setContents(nextContents);
        playSound('/sounds/success-3.mp3');

        if (changedPositionsByLibrary.size > 0) {
          try {
            await Promise.all(
              [...changedPositionsByLibrary.entries()].map(
                ([affectedLibraryId, changedPositions]) =>
                  updateContentsPositionsApi(affectedLibraryId, changedPositions)
              )
            );
          } catch (positionError) {
            console.error('Failed to persist star reorder:', positionError);
            const recovered = await refreshAffectedLibraries(affectedLibraryIds);
            if (!recovered) {
              appState.setContents(currentContents);
            }
          }
        }
      } catch (error) {
        const successfulLibraryIds = [
          ...new Set(targetContents.map((content) => content.library_id)),
        ];
        const recovered = await refreshAffectedLibraries(successfulLibraryIds);
        if (!recovered) {
          appState.setContents(currentContents);
        }
        console.error('Failed to toggle star:', error);
      } finally {
        setUpdatingStarIds((previous) => {
          const next = new Set(previous);
          targetContentIds.forEach((id) => next.delete(id));
          return next;
        });
      }
    },
    []
  );

  // ============================================================
  // 编辑/删除/移动处理
  // ============================================================

  const handleEdit = useCallback(
    (contentId: number) => {
      openEditContentModal(contentId);
    },
    [openEditContentModal]
  );

  const handleInsert = useCallback(async (contentId: number, contentIds?: number[]) => {
    const targetContentIds =
      contentIds ?? resolveInsertTargetContentIds(contentId, orderedSelectedContentIdsRef.current);
    const orderedContents = targetContentIds.map((id) => contentByIdRef.current.get(id) ?? null);

    try {
      const result = await executeOrderedContentInsert(orderedContents);
      if (result?.success) {
        playSound('/sounds/success-2.mp3');
      }
    } catch (error) {
      console.error('[ContentList] Context menu insert failed:', error);
    }
  }, []);

  const handleDelete = useCallback(
    (contentId: number, contentIds?: number[]) => {
      openDeleteContentModal(
        contentId,
        contentIds ?? resolveDeleteTargetContentIds(contentId, orderedSelectedContentIdsRef.current)
      );
    },
    [openDeleteContentModal]
  );

  const handleMove = useCallback(
    (contentId: number, contentIds?: number[]) => {
      openMoveContentModal(
        contentId,
        contentIds ?? resolveMoveTargetContentIds(contentId, orderedSelectedContentIdsRef.current)
      );
    },
    [openMoveContentModal]
  );

  const handleContextMenuOpen = useCallback((contentId: number) => {
    if (orderedSelectedContentIdsRef.current.includes(contentId)) {
      return [...orderedSelectedContentIdsRef.current];
    }

    const nextSelectedContentIds = selectSingleContentInStores(contentId, 'content-list');
    orderedSelectedContentIdsRef.current = nextSelectedContentIds;
    return [...nextSelectedContentIds];
  }, []);

  // ============================================================
  // AI 结果应用处理
  // ============================================================

  const handleApplyAiResult = useCallback(
    async (contentId: number, nextValue: string) => {
      const target = contentById.get(contentId);
      if (!target) {
        throw new Error(t('searchResults.contentNotFound'));
      }

      const nextTextValue = target.content_type === 'text' ? nextValue : target.text_value;
      const nextNoteText =
        target.content_type === 'text'
          ? (target.note_text ?? null)
          : nextValue.trim()
            ? nextValue
            : null;

      const { invoke } = await import('@tauri-apps/api/core');
      const updated = await invoke<Content>('update_content', {
        input: {
          id: contentId,
          text_value: nextTextValue,
          image_path: target.image_path ?? null,
          video_path: target.video_path ?? null,
          audio_path: target.audio_path ?? null,
          note_text: nextNoteText,
        },
      });

      const updates = {
        text_value: updated.text_value,
        note_text: updated.note_text,
        updated_at: updated.updated_at,
      };

      updateContent(contentId, updates);
      updateAppContent(contentId, updates);
    },
    [contentById, updateContent, updateAppContent]
  );

  // ============================================================
  // 保存为新内容处理
  // ============================================================

  const handleSaveAsNewContent = useCallback(
    async (text: string, targetLibraryId: number) => {
      const newContent = await createContent(
        targetLibraryId,
        'text',
        text,
        null, // imagePath
        null, // noteText
        null, // videoPath
        null // audioPath
      );

      try {
        const refreshedContents = await getContents(targetLibraryId);
        const contentStoreState = useContentStore.getState();
        const appStoreState = useAppStore.getState();

        contentStoreState.setContents(
          mergeRefreshedLibrariesContents(contentStoreState.contents, refreshedContents)
        );
        appStoreState.setContents(
          mergeRefreshedLibrariesContents(appStoreState.contents, refreshedContents)
        );
      } catch (refreshError) {
        console.error('Failed to refresh library after save as new content:', refreshError);
        const contentStoreState = useContentStore.getState();
        const appStoreState = useAppStore.getState();

        contentStoreState.setContents(
          insertContentWithPositionShift(contentStoreState.contents, newContent)
        );
        appStoreState.setContents(
          insertContentWithPositionShift(appStoreState.contents, newContent)
        );
      }
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
    },
    [setLastAddedContentId]
  );

  // ============================================================
  // 中键点击插入处理
  // ============================================================

  const handleMiddleClickInsert = useCallback(async (contentId: number, e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 1 || inputModeRef.current !== 'normal') {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    try {
      const content = contentByIdRef.current.get(contentId);
      // "Any selected row" means any row currently inside the ordered
      // multi-selection can trigger insertion of the full ordered selection.
      const { shouldInsertOrderedSelection, orderedContents } =
        resolveOrderedSelectionMiddleClickInsert(
          contentId,
          orderedSelectedContentIdsRef.current,
          (selectedId) => contentByIdRef.current.get(selectedId) ?? null
        );

      if (shouldInsertOrderedSelection) {
        const result = await executeOrderedContentInsert(orderedContents);
        if (result?.success) {
          playSound('/sounds/success-2.mp3');
        }
        return;
      }

      const result = await executeContentInsert(contentId, { content });
      if (result?.success) {
        playSound('/sounds/success-2.mp3');
      }
    } catch (error) {
      console.error('[ContentList] Middle click insert failed:', error);
    }
  }, []);

  // ============================================================
  // 渲染配置
  // ============================================================

  // Only render SortableContext when there are items to sort
  // This avoids unnecessary React context creation and DnD Kit strategy computation when list is empty
  // Cross-library drag to empty library is handled by LibraryDndContext (parent component)
  const hasItems = sortedContents.length > 0;

  const getRowHeight = useCallback(
    (index: number): number => {
      return rowHeights[index] ?? DRAG_TEXT_ROW_HEIGHT;
    },
    [rowHeights]
  );

  const isHoverSuppressed = dragPreview.activeSortableId !== null;
  const listContainerClassName = `relative w-full${isHoverSuppressed ? ' content-hover-suppressed' : ''}`;

  const rowProps = useMemo<VirtualizedRowProps>(
    () => ({
      sortedContents,
      libraryId,
      activeSortableId: dragPreview.activeSortableId,
      aiOverlayOpenSortableId,
      activeDragSelectionContentIds,
      selectedContentId,
      selectedContentIds: orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      onSelect: handleSelect,
      onMiddleClickInsert: handleMiddleClickInsert,
      onToggleStar: handleToggleStar,
      onEdit: handleEdit,
      onInsert: handleInsert,
      onMove: handleMove,
      onDelete: handleDelete,
      onApplyAiResult: handleApplyAiResult,
      onAiOverlayVisibilityChange: handleAiOverlayVisibilityChange,
      onContextMenuOpen: handleContextMenuOpen,
      onSaveAsNewContent: handleSaveAsNewContent,
      updatingStarIds,
      isSortable: isManualSort,
    }),
    [
      sortedContents,
      libraryId,
      dragPreview.activeSortableId,
      aiOverlayOpenSortableId,
      activeDragSelectionContentIds,
      selectedContentId,
      orderedSelectedContentIds,
      showContentItemTooltip,
      aiEngineConfig,
      resolveStarActionLabel,
      handleSelect,
      handleMiddleClickInsert,
      handleToggleStar,
      handleEdit,
      handleInsert,
      handleMove,
      handleDelete,
      handleApplyAiResult,
      isManualSort,
      handleAiOverlayVisibilityChange,
      handleContextMenuOpen,
      handleSaveAsNewContent,
      updatingStarIds,
    ]
  );

  // ============================================================
  // 渲染
  // ============================================================

  // SORT_MODE_SELECTOR_HEIGHT removed — selector moved to App.tsx

  const renderContentList = () => {
    if (!hasItems) {
      return (
        <div
          className={listContainerClassName}
          style={{ height: height }}
          onMouseDownCapture={handleListBackgroundMouseDown}
          data-testid="draggable-content-list-container"
        >
          <div
            ref={scrollContainerRef}
            className="w-full overflow-y-auto scrollbar-hide flex flex-col gap-0.5"
            style={{ height: height }}
          >
            {isLoading && (
              <div className="flex items-center justify-center py-8 text-foreground-variant">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-secondary mr-3"></div>
                <span>{t('contentList.moving')}</span>
              </div>
            )}
            {errorMessage && (
              <div className="bg-destructive/90 border border-destructive text-foreground px-4 py-2 rounded-lg mb-4">
                {t('contentList.failedToMove', { message: errorMessage })}
              </div>
            )}
          </div>
          <MoreContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={true} />
        </div>
      );
    }

    const listContent = (
      <div
        ref={listContainerRef}
        className={listContainerClassName}
        style={{ height: height }}
        onMouseDownCapture={handleListBackgroundMouseDown}
        data-testid="draggable-content-list-container"
      >
        <List
          key={`library-list-${libraryId}`}
          listRef={listRef}
          defaultHeight={height}
          rowCount={sortedContents.length}
          rowHeight={getRowHeight}
          rowComponent={VirtualizedContentRow}
          rowProps={rowProps}
          overscanCount={2}
          onRowsRendered={handleRowsRendered}
          className="scrollbar-hide"
        />

        <TopContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={false} />

        {dropLine.visible && (
          <div
            data-testid="drop-line-indicator"
            className={[
              'drop-line-indicator',
              dropLine.blocked ? 'drop-line-indicator--blocked' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-blocked={dropLine.blocked ? 'true' : 'false'}
            style={{ top: `${dropLine.top}px` }}
          />
        )}

        {(isLoading || errorMessage) && (
          <div className="absolute top-2 left-2 right-2 z-10 flex flex-col gap-2 pointer-events-none">
            {isLoading && (
              <div className="flex items-center justify-center py-2 px-3 rounded-lg bg-background/90 text-foreground-variant">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-secondary mr-3"></div>
                <span>{t('contentList.moving')}</span>
              </div>
            )}
            {errorMessage && (
              <div className="bg-destructive/90 border border-destructive text-foreground px-4 py-2 rounded-lg">
                {t('contentList.failedToMove', { message: errorMessage })}
              </div>
            )}
          </div>
        )}

        <MoreContentIndicator scrollContainer={resolveActiveScrollContainer()} isEmpty={false} />
      </div>
    );

    if (isManualSort) {
      return (
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          {listContent}
        </SortableContext>
      );
    }

    return listContent;
  };

  return <>{renderContentList()}</>;
};

// ============================================================
// 导出
// ============================================================

// Export components for reuse in non-sortable contexts.
export { BaseContentItem } from './BaseContentItem';
export { DragOverlayItem } from './DragOverlayItem';
export { DragOverlayItem as default } from './DragOverlayItem';
