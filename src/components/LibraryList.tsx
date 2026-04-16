import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDndMonitor } from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { LibraryItem } from "./LibraryItem";
import { DroppableLibraryZone } from "./DroppableLibraryZone";
import { Tooltip } from "./Tooltip";
import { Library as LibraryType } from "../types";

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

/**
 * SortableLibraryItem - A library item that can be reordered within the list
 *
 * Uses useSortable to participate in the parent DndContext's sortable context.
 * The droppable zone inside allows content items to be dropped into this library.
 */
interface SortableLibraryItemProps {
  library: Library;
  isSelected: boolean;
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onRename?: () => void;
  onDelete?: () => void;
  /** Source library ID during drag (used to highlight valid drop targets) */
  dragSourceLibraryId: number | null;
  /** Current library ID hovered as drop target during content drag */
  dragOverLibraryId: number | null;
}

const SortableLibraryItem: React.FC<SortableLibraryItemProps> = ({
  library,
  isSelected,
  onSelect,
  onContextMenu,
  onRename,
  onDelete,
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

  // Prepare DnD props for LibraryItem (only for non-clipboard libraries)
  const dndProps = library.isClipboardHistory ? {} : { ...attributes, ...listeners };

  const item = (
    <div ref={setNodeRef} style={style}>
      <LibraryItem
        id={library.id}
        name={library.name}
        contentCount={library.contentCount}
        isSelected={isSelected}
        isClipboardHistory={library.isClipboardHistory || false}
        onSelect={onSelect}
        onContextMenu={onContextMenu}
        onRename={onRename}
        onDelete={onDelete}
        dndAttributes={dndProps}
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
  // Track source library ID during drag to highlight valid drop targets
  const [dragSourceLibraryId, setDragSourceLibraryId] = useState<number | null>(null);
  const [dragOverLibraryId, setDragOverLibraryId] = useState<number | null>(null);
  const [showLeftEdgeFade, setShowLeftEdgeFade] = useState(false);
  const [showRightEdgeFade, setShowRightEdgeFade] = useState(false);
  const [isAllLibrariesMenuOpen, setIsAllLibrariesMenuOpen] = useState(false);
  const [allLibrariesQuery, setAllLibrariesQuery] = useState("");
  const listStripRef = useRef<HTMLDivElement>(null);
  const allLibrariesMenuRef = useRef<HTMLDivElement>(null);
  const allLibrariesButtonRef = useRef<HTMLButtonElement>(null);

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
      } else {
        setDragSourceLibraryId(null);
        setDragOverLibraryId(null);
      }
    },
    onDragMove: (event) => {
      const activeData = event.active.data.current as
        | { type?: string; libraryId?: number }
        | undefined;
      if (activeData?.type !== "content" || activeData?.libraryId == null) {
        setDragOverLibraryId(null);
        return;
      }

      const overId = event.over?.id ? String(event.over.id) : null;
      const overLibraryId = parseLibraryOverId(overId);
      const isCrossLibraryTarget = overLibraryId !== null && overLibraryId !== activeData.libraryId;
      setDragOverLibraryId(isCrossLibraryTarget ? overLibraryId : null);
    },
    onDragEnd: () => {
      setDragSourceLibraryId(null);
      setDragOverLibraryId(null);
    },
    onDragCancel: () => {
      setDragSourceLibraryId(null);
      setDragOverLibraryId(null);
    },
  });

  const customLibraries = libraries.filter((lib) => !lib.isClipboardHistory);
  const clipboardLibrary = libraries.find((lib) => lib.isClipboardHistory);
  const normalizedAllLibrariesQuery = allLibrariesQuery.trim().toLowerCase();
  const visibleAllLibraries = useMemo(() => {
    if (!normalizedAllLibrariesQuery) {
      return libraries;
    }
    return libraries.filter((library) =>
      library.name.toLowerCase().includes(normalizedAllLibrariesQuery)
    );
  }, [libraries, normalizedAllLibrariesQuery]);

  useEffect(() => {
    if (!isAllLibrariesMenuOpen) {
      setAllLibrariesQuery("");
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

  return (
    <div className="flex items-center gap-2">
      {/* Library list */}
      <div className="relative flex-1 min-w-0">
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
            <div className="flex items-center gap-2 min-w-max">
              {clipboardLibrary && (
                <SortableLibraryItem
                  key={clipboardLibrary.id}
                  library={clipboardLibrary}
                  isSelected={selectedLibraryId === clipboardLibrary.id}
                  onSelect={() => onSelectLibrary(clipboardLibrary.id)}
                  onContextMenu={(e) => onLibraryContextMenu?.(clipboardLibrary.id, e)}
                  dragSourceLibraryId={dragSourceLibraryId}
                  dragOverLibraryId={dragOverLibraryId}
                />
              )}
              {customLibraries.map((library) => (
                <SortableLibraryItem
                  key={library.id}
                  library={library}
                  isSelected={selectedLibraryId === library.id}
                  onSelect={() => onSelectLibrary(library.id)}
                  onContextMenu={(e) => onLibraryContextMenu?.(library.id, e)}
                  onRename={() => onRenameLibrary?.(library.id)}
                  onDelete={() => onDeleteLibrary?.(library.id)}
                  dragSourceLibraryId={dragSourceLibraryId}
                  dragOverLibraryId={dragOverLibraryId}
                />
              ))}
            </div>
          </SortableContext>
        </div>
      </div>

      {/* Library actions */}
      <div className="flex items-center gap-2 flex-shrink-0">
        {onCreateLibrary && (
          <Tooltip content="Create New Library" placement="bottom">
            <button
              type="button"
              aria-label="Create library"
              onClick={onCreateLibrary}
              className="
                h-10 px-3 rounded-xl text-sm font-semibold perfect-flat transition-colors duration-200
                border border-border/20 bg-surface text-foreground hover:bg-surface-variant
              "
            >
              CREATE
            </button>
          </Tooltip>
        )}

        {/* All libraries dropdown */}
        <div className="relative" onPointerDown={(event) => event.stopPropagation()}>
          <Tooltip content="All Libraries" placement="bottom">
            <button
              ref={allLibrariesButtonRef}
              type="button"
              aria-label="Show all libraries"
              aria-haspopup="dialog"
              aria-expanded={isAllLibrariesMenuOpen}
              onClick={() => setIsAllLibrariesMenuOpen((open) => !open)}
              className={`
                h-10 px-3 rounded-xl text-sm font-semibold perfect-flat transition-colors duration-200
                border border-border/20
                ${
                  isAllLibrariesMenuOpen
                    ? "bg-secondary text-background border-secondary"
                    : "bg-surface text-foreground hover:bg-surface-variant"
                }
              `}
            >
              ALL
            </button>
          </Tooltip>

          {isAllLibrariesMenuOpen && (
            <div
              ref={allLibrariesMenuRef}
              role="dialog"
              aria-label="All libraries"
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
                  placeholder="Search libraries..."
                  aria-label="Search all libraries"
                  autoFocus
                  className="w-full px-3 py-2 rounded-md bg-background text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
                />
              </div>

              {visibleAllLibraries.length === 0 ? (
                <p className="p-3 text-sm text-foreground-variant">No matching library.</p>
              ) : (
                <ul className="max-h-64 overflow-y-auto scrollbar-hide">
                  {visibleAllLibraries.map((library) => {
                    const isSelected = selectedLibraryId === library.id;
                    return (
                      <li key={`all-libraries-item-${library.id}`}>
                        <button
                          type="button"
                          onClick={() => handleSelectLibraryFromMenu(library.id)}
                          className={`
                            w-full px-3 py-2 text-left text-sm transition-colors duration-200 perfect-flat
                            flex items-center justify-between gap-3
                            ${
                              isSelected
                                ? "bg-secondary font-bold"
                                : "text-foreground/70 hover:bg-primary"
                            }
                          `}
                        >
                          <span className="truncate">{library.name}</span>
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
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
