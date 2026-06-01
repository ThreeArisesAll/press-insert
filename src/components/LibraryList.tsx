/**
 * LibraryList 组件
 *
 * 显示和管理 libraries 列表，支持：
 * - Library 拖拽重新排序
 * - 跨 library 内容拖拽
 * - 所有 libraries 下拉菜单
 *
 * @module LibraryList
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SortableContext, horizontalListSortingStrategy } from '@dnd-kit/sortable';
import { useI18n } from '../i18n';
import { SortableLibraryItem } from './LibraryList/SortableLibraryItem';
import { AllLibrariesDropdown } from './LibraryList/AllLibrariesDropdown';
import { Tooltip } from './Tooltip';
import { Eraser, Plus } from './icons';
import { useLibraryListDrag, useContentDragAutoScroll } from './LibraryList/useLibraryListDrag';
import {
  computeEdgeMaskStyle,
  computeEdgeFadesVisibility,
  getLibraryDropLinePosition,
} from './LibraryList/libraryListDragUtils';
import type { Library, LibraryListProps } from './LibraryList/types';

export type { Library, LibraryListProps };

export const LibraryList: React.FC<LibraryListProps> = ({
  libraries,
  selectedLibraryId,
  onSelectLibrary,
  onCreateLibrary,
  onLibraryContextMenu,
  onRenameLibrary,
  onDeleteLibrary,
  onClearLibrary,
}) => {
  const { t } = useI18n();

  const [isAllLibrariesMenuOpen, setIsAllLibrariesMenuOpen] = useState(false);
  const [showLeftEdgeFade, setShowLeftEdgeFade] = useState(false);
  const [showRightEdgeFade, setShowRightEdgeFade] = useState(false);
  const [libraryDropLine, setLibraryDropLine] = useState({ visible: false, left: 0 });

  const stripViewportRef = useRef<HTMLDivElement>(null);
  const listStripRef = useRef<HTMLDivElement>(null);

  const customLibraries = useMemo(
    () => libraries.filter((lib) => !lib.isClipboardHistory),
    [libraries]
  );
  const clipboardLibrary = useMemo(
    () => libraries.find((lib) => lib.isClipboardHistory),
    [libraries]
  );
  const isSelectedLibraryEmpty = useMemo(() => {
    const selected = libraries.find((lib) => lib.id === selectedLibraryId);
    return !selected || selected.contentCount === 0;
  }, [libraries, selectedLibraryId]);

  const {
    dragSourceLibraryId,
    dragOverLibraryId,
    libraryDragPreview,
    isReorderingLibraries,
    contentDragRuntimeRef,
    sortableItemNodesRef,
    registerItemNode,
    resetContentDragRuntime,
    computeAndApplyLibraryReorderProjection,
    hideLibraryDropLine,
    clearLibraryReorderProjection,
    isAltPressed,
    setIsAltPressed,
  } = useLibraryListDrag({ libraries, selectedLibraryId, customLibraries, listStripRef });

  useContentDragAutoScroll(
    dragSourceLibraryId,
    isAltPressed,
    isReorderingLibraries,
    contentDragRuntimeRef,
    listStripRef
  );

  const syncEdgeFades = useCallback(() => {
    const strip = listStripRef.current;
    if (!strip) {
      setShowLeftEdgeFade(false);
      setShowRightEdgeFade(false);
      return;
    }

    const { showLeftEdgeFade: left, showRightEdgeFade: right } = computeEdgeFadesVisibility(
      strip.scrollLeft,
      strip.scrollWidth,
      strip.clientWidth
    );
    setShowLeftEdgeFade(left);
    setShowRightEdgeFade(right);
  }, []);

  const syncLibraryDropLine = useCallback(
    (activeLibraryId: string | null, insertionIndex: number | null) => {
      const viewportNode = stripViewportRef.current;
      if (!viewportNode) {
        hideLibraryDropLine();
        return;
      }

      const viewportRect = viewportNode.getBoundingClientRect();
      const position = getLibraryDropLinePosition({
        activeLibraryId,
        insertionIndex,
        customLibraries,
        sortableItemNodes: sortableItemNodesRef.current,
        viewportRect,
      });

      setLibraryDropLine((previous) => {
        if (!previous.visible && !position.visible) {
          return previous;
        }
        if (previous.visible && position.visible && Math.abs(previous.left - position.left) < 0.5) {
          return previous;
        }
        return position;
      });
    },
    [customLibraries, sortableItemNodesRef, hideLibraryDropLine]
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const resolveFocusedLibraryItem = (event: KeyboardEvent): HTMLElement | null => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const targetLibraryItem = target?.closest<HTMLElement>('[data-library-item]') ?? null;
      if (targetLibraryItem) {
        return targetLibraryItem;
      }

      const activeElement = document.activeElement;
      if (!(activeElement instanceof HTMLElement)) {
        return null;
      }

      return activeElement.closest<HTMLElement>('[data-library-item]');
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Alt') {
        setIsAltPressed(true);
        return;
      }

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const focusedLibraryItem = resolveFocusedLibraryItem(event);
        focusedLibraryItem?.blur();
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
      setIsAltPressed(false);
    };
  }, [setIsAltPressed]);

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

  const listEdgeMaskStyle = useMemo(
    () => computeEdgeMaskStyle(showLeftEdgeFade, showRightEdgeFade),
    [showLeftEdgeFade, showRightEdgeFade]
  );

  useEffect(() => {
    syncEdgeFades();
  }, [libraries, syncEdgeFades]);

  useEffect(() => {
    if (typeof window === 'undefined' || libraryDragPreview.activeLibraryId) {
      return;
    }

    const rafId = window.requestAnimationFrame(() => {
      const selectedLibraryNode = sortableItemNodesRef.current.get(selectedLibraryId);
      if (!selectedLibraryNode || !selectedLibraryNode.isConnected) {
        return;
      }

      selectedLibraryNode.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      syncEdgeFades();
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [libraryDragPreview.activeLibraryId, selectedLibraryId, syncEdgeFades, sortableItemNodesRef]);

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

    strip.addEventListener('scroll', handleStripScroll, { passive: true });
    window.addEventListener('resize', handleWindowResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncEdgeFades();
      });
      resizeObserver.observe(strip);
      if (strip.firstElementChild) {
        resizeObserver.observe(strip.firstElementChild);
      }
    }

    return () => {
      strip.removeEventListener('scroll', handleStripScroll);
      window.removeEventListener('resize', handleWindowResize);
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

    strip.addEventListener('scroll', handleStripGeometryChange, { passive: true });
    window.addEventListener('resize', handleStripGeometryChange);

    return () => {
      strip.removeEventListener('scroll', handleStripGeometryChange);
      window.removeEventListener('resize', handleStripGeometryChange);
    };
  }, [libraryDragPreview, syncLibraryDropLine]);

  useEffect(() => {
    return () => {
      resetContentDragRuntime();
      clearLibraryReorderProjection();
    };
  }, [clearLibraryReorderProjection, resetContentDragRuntime]);

  const handleToggleAllLibrariesMenu = useCallback(() => {
    setIsAllLibrariesMenuOpen((open) => !open);
  }, []);

  useEffect(() => {
    const handleLibrariesMenuToggle = () => {
      setIsAllLibrariesMenuOpen((open) => !open);
    };

    window.addEventListener('libraries-menu:toggle', handleLibrariesMenuToggle);
    return () => {
      window.removeEventListener('libraries-menu:toggle', handleLibrariesMenuToggle);
    };
  }, []);

  return (
    <div className="flex items-center gap-4">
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
            style={{ left: `${libraryDropLine.left}px` }}
          />
        )}
      </div>

      <div className="flex items-center flex-shrink-0">
        <AllLibrariesDropdown
          isOpen={isAllLibrariesMenuOpen}
          libraries={libraries}
          selectedLibraryId={selectedLibraryId}
          onToggle={handleToggleAllLibrariesMenu}
          onSelectLibrary={onSelectLibrary}
          onCreateLibrary={onCreateLibrary}
        />

        {onClearLibrary && (
          <Tooltip content={t('clearLibrary.title')} placement="bottom">
            <button
              type="button"
              aria-label={t('clearLibrary.title')}
              onClick={onClearLibrary}
              disabled={isSelectedLibraryEmpty}
              className={`
                h-10 px-3 rounded-none text-sm font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20
                ${
                  isSelectedLibraryEmpty
                    ? 'bg-surface text-foreground-variant cursor-not-allowed opacity-50'
                    : 'bg-surface text-foreground hover:bg-surface-variant cursor-pointer'
                }
              `}
            >
              <Eraser className="w-4 h-4" />
            </button>
          </Tooltip>
        )}

        {onCreateLibrary && (
          <Tooltip content={t('libraryList.createNew')} placement="bottom">
            <button
              type="button"
              aria-label={t('libraryList.createNew')}
              onClick={onCreateLibrary}
              className="
                h-10 px-3 rounded-r-xl text-sm font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20 bg-surface text-foreground hover:bg-surface-variant
              "
            >
              <Plus className="w-4 h-4" />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
};
