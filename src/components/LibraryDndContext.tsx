/**
 * LibraryDndContext - Global drag and drop context for cross-library operations
 *
 * This component wraps all libraries and provides a single DndContext that enables
 * content items to be dragged between different libraries. It handles:
 *
 * - Drag end events (executing move operation for different libraries)
 * - Collision routing for same-library reorder vs cross-library move
 * - Same-library block reorder for Ctrl multi-selection within one star group
 *
 * The component uses a composite ID scheme (contentId-libraryId) to uniquely
 * identify content items across libraries.
 *
 * Note: Reordering within the same library is handled by ContentList's
 * internal drag-and-drop, not by this component.
 *
 * @example
 * ```tsx
 * <LibraryDndContext
 *   libraries={libraries}
 *   onMoveContent={(contentIds, fromLibraryId, toLibraryId) => {
 *     // Handle moving one or more contents between libraries
 *   }}
 * >
 *   <YourLibraryComponents />
 * </LibraryDndContext>
 * ```
 */

import React, { useCallback, useMemo, useState, useEffect, useRef } from "react";
import {
  DndContext,
  DragEndEvent,
  pointerWithin,
  rectIntersection,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  KeyboardCode,
  useSensor,
  useSensors,
  CollisionDetection,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { restrictToFirstScrollableAncestor } from "@dnd-kit/modifiers";
import { useI18n } from "../i18n";
import { Content, Library } from "../types";
import {
  useContentDragSelectionStore,
  useProjectedDropPlacementStore,
  useProjectedLibraryReorderStore,
  useSelectionStore,
} from "../store";
import {
  resolveDestinationIndexFromInsertion,
  resolveSameLibraryReorder,
  resolveSameLibraryReorderSelection,
  sortContentsForDisplay,
} from "../utils/contentReorder";
import { resolveMoveTargetContentIds } from "../utils/moveSelection";

const DRAGGING_CURSOR_CLASS = "dragging-cursor-grabbing";

/**
 * Detect device capabilities for sensor configuration
 */
function detectDeviceCapabilities() {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return { hasTouch: false, hasPointer: false, hasCoarsePointer: false, maxTouchPoints: 0, userAgent: "unknown" };
  }

  const hasTouch = "ontouchstart" in window || navigator.maxTouchPoints > 0;
  const hasPointer = typeof window.matchMedia === "function" ? window.matchMedia("(pointer: fine)").matches : false;
  const hasCoarsePointer =
    typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)").matches : false;

  return {
    hasTouch,
    hasPointer,
    hasCoarsePointer,
    maxTouchPoints: navigator.maxTouchPoints,
    userAgent: navigator.userAgent,
  };
}

/**
 * Props for the LibraryDndContext component
 *
 * @property children - React nodes that will be wrapped with drag-and-drop context
 * @property libraries - Array of libraries for destination target resolution
 * @property contents - Array of all contents for reorder operations
 * @property onMoveContent - Callback invoked when content is moved between libraries
 *                          Receives (contentIds, fromLibraryId, toLibraryId)
 * @property onReorderLibraries - Callback invoked when libraries are reordered
 * @property onReorderContent - Callback invoked when content is reordered within the same library
 */
interface LibraryDndContextProps {
  /** Child components that will be wrapped with drag-and-drop context */
  children: React.ReactNode;
  /** Array of libraries for destination target resolution */
  libraries?: Library[];
  /** Array of all contents for reorder operations */
  contents?: Content[];
  /**
   * Callback invoked when content is moved between different libraries
   * @param contentIds - The IDs of the contents being moved
   * @param fromLibraryId - The source library ID
   * @param toLibraryId - The destination library ID
   */
  onMoveContent: (contentIds: number[], fromLibraryId: number, toLibraryId: number) => Promise<void> | void;
  /** Optional callback for surfacing move failures */
  onMoveError?: (message: string) => void;
  /**
   * Callback invoked when libraries are reordered
   * @param libraries - The reordered array of libraries
   */
  onReorderLibraries?: (libraries: Library[]) => void;
  /**
   * Callback invoked when content is reordered within the same library
   * @param libraryId - The library ID
   * @param contents - The reordered contents array with updated positions
   */
  onReorderContent?: (libraryId: number, contents: Content[]) => void;
}

/**
 * Parsed drag data containing content and library IDs
 *
 * @internal
 */
interface DragData {
  /** The unique identifier of the content being dragged */
  contentId: number;
  /** The library ID where the dragged content originated */
  libraryId: number;
}

export const LibraryDndContext: React.FC<LibraryDndContextProps> = ({
  children,
  libraries = [],
  contents = [],
  onMoveContent,
  onMoveError,
  onReorderLibraries,
  onReorderContent,
}) => {
  const { t } = useI18n();
  // Detect device capabilities on mount
  const [deviceCapabilities, setDeviceCapabilities] = useState(() => detectDeviceCapabilities());
  const [isAltPressed, setIsAltPressed] = useState(false);
  const [activeDragType, setActiveDragType] = useState<string | null>(null);
  const isAltPressedRef = useRef(false);
  // Prevent duplicate reorder calls during RAF callbacks
  const isReorderingRef = useRef(false);

  useEffect(() => {
    const capabilities = detectDeviceCapabilities();
    setDeviceCapabilities(capabilities);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Alt") {
        isAltPressedRef.current = true;
        setIsAltPressed(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Alt") {
        isAltPressedRef.current = false;
        setIsAltPressed(false);
      }
    };

    const handleWindowBlur = () => {
      isAltPressedRef.current = false;
      setIsAltPressed(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
      isAltPressedRef.current = false;
      setIsAltPressed(false);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleSearchFocusShortcut = (event: KeyboardEvent) => {
      const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
      const modifierKey = isMac ? event.metaKey : event.ctrlKey;

      if (modifierKey && event.key.toLowerCase() === "f" && !event.shiftKey) {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("search:focus"));
      }
    };

    window.addEventListener("keydown", handleSearchFocusShortcut, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleSearchFocusShortcut, { capture: true });
    };
  }, []);

  // Configure sensors with activation constraint to prevent accidental drags
  // Use different activation constraints based on device type
  const pointerActivationDistance = deviceCapabilities.hasCoarsePointer ? 6 : 4;
  const touchDelay = deviceCapabilities.hasCoarsePointer ? 180 : 220;
  const touchTolerance = deviceCapabilities.hasCoarsePointer ? 8 : 6;

  const pointerSensor = useSensor(PointerSensor, { activationConstraint: { distance: pointerActivationDistance } });
  const touchSensor = useSensor(TouchSensor, {
    activationConstraint: { delay: touchDelay, tolerance: touchTolerance },
  });
  const keyboardSensor = useSensor(KeyboardSensor, {
    keyboardCodes: {
      start: [KeyboardCode.Space],
      cancel: [KeyboardCode.Esc],
      end: [KeyboardCode.Space, KeyboardCode.Tab],
    },
  });
  const sensors = useSensors(pointerSensor, touchSensor, keyboardSensor);
  const sortedContentsByLibrary = useMemo(() => {
    const contentGroups = new Map<number, Content[]>();
    for (const content of contents) {
      const existingGroup = contentGroups.get(content.library_id);
      if (existingGroup) {
        existingGroup.push(content);
      } else {
        contentGroups.set(content.library_id, [content]);
      }
    }
    for (const [libraryId, libraryContents] of contentGroups) {
      contentGroups.set(libraryId, sortContentsForDisplay(libraryContents));
    }
    return contentGroups;
  }, [contents]);

  const setDraggingCursor = useCallback((dragging: boolean) => {
    if (typeof document === "undefined") {
      return;
    }

    const root = document.documentElement;
    const body = document.body;
    if (!root || !body) {
      return;
    }

    if (dragging) {
      root.classList.add(DRAGGING_CURSOR_CLASS);
      body.classList.add(DRAGGING_CURSOR_CLASS);
      return;
    }

    root.classList.remove(DRAGGING_CURSOR_CLASS);
    body.classList.remove(DRAGGING_CURSOR_CLASS);
  }, []);

  useEffect(() => {
    return () => {
      setDraggingCursor(false);
    };
  }, [setDraggingCursor]);

  /**
   * Parse library target ID from collision target.
   * Supports:
   * - "library-{id}" (drop zone wrapper)
   * - "{id}" (sortable library item id fallback)
   */
  const parseLibraryTargetId = useCallback(
    (id: string | null): number | null => {
      if (!id) return null;

      if (id.startsWith("library-")) {
        const parsed = Number(id.replace("library-", ""));
        return Number.isNaN(parsed) ? null : parsed;
      }

      if (/^\d+$/.test(id)) {
        const parsed = Number(id);
        return libraries.some((lib) => lib.id === parsed) ? parsed : null;
      }

      // Content sortable IDs use "contentId-libraryId". If a different
      // library content row is reported as drop target, resolve the library
      // from the trailing segment so cross-library moves still route correctly.
      if (id.includes("-")) {
        const segments = id.split("-");
        const parsed = Number(segments[segments.length - 1]);
        return Number.isNaN(parsed) || !libraries.some((lib) => lib.id === parsed) ? null : parsed;
      }

      return null;
    },
    [libraries],
  );
  const isExplicitLibraryTargetId = useCallback((id: string | null): boolean => {
    if (!id) return false;
    return id.startsWith("library-") || /^\d+$/.test(id);
  }, []);

  /**
   * Parse drag data from active id
   * Supports formats: "contentId-libraryId" or legacy "contentId"
   */
  const parseDragData = (id: string | number, data?: { libraryId?: number }): DragData => {
    const idStr = String(id);
    const contentIdStr = idStr.includes("-") ? idStr.split("-")[0] : idStr;
    const contentId = Number(contentIdStr);

    if (idStr.includes("-")) {
      const parts = idStr.split("-");
      const parsedLibraryId = Number(parts[parts.length - 1]);
      if (!Number.isNaN(parsedLibraryId)) {
        return { contentId, libraryId: parsedLibraryId };
      }
    }

    const dataLibraryId = Number(data?.libraryId);
    if (!Number.isNaN(dataLibraryId)) {
      return { contentId, libraryId: dataLibraryId };
    }

    return { contentId, libraryId: Number.NaN };
  };

  /**
   * Handle drag end - route to move or reorder based on destination
   */
  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      useContentDragSelectionStore.getState().clearDrag();
      setActiveDragType(null);
      setDraggingCursor(false);
      const { active, over } = event;

      // Check if this is a library reorder operation
      const activeData = active.data.current as { type?: string; libraryId?: number } | undefined;
      if (activeData?.type === "library" && onReorderLibraries) {
        const projectedLibraryReorderPlacement = useProjectedLibraryReorderStore
          .getState()
          .getProjectedLibraryReorderPlacement();
        useProjectedLibraryReorderStore.getState().clearProjectedLibraryReorderPlacement();

        if (
          !projectedLibraryReorderPlacement ||
          projectedLibraryReorderPlacement.activeLibraryId !== String(active.id)
        ) {
          return;
        }

        const activeLibraryId = parseLibraryTargetId(String(active.id));
        if (activeLibraryId == null) {
          return;
        }

        const clipboardLibraries = libraries.filter((library) => library.library_type === "clipboard");
        const customLibraries = libraries.filter((library) => library.library_type !== "clipboard");
        const oldIndex = customLibraries.findIndex((library) => library.id === activeLibraryId);
        if (oldIndex === -1) {
          return;
        }

        const newIndex = resolveDestinationIndexFromInsertion(
          projectedLibraryReorderPlacement.insertionIndex,
          oldIndex,
          customLibraries.length,
        );
        if (newIndex === oldIndex) {
          return;
        }

        const reorderedLibraries = [...clipboardLibraries, ...arrayMove(customLibraries, oldIndex, newIndex)];
        onReorderLibraries(reorderedLibraries);
        return;
      }
      useProjectedLibraryReorderStore.getState().clearProjectedLibraryReorderPlacement();

      // Content move operation
      // Parse source library ID from event (not from state) to avoid race conditions
      // The event.active.id contains the composite ID format: "contentId-libraryId"
      const { contentId, libraryId: fromLibraryId } = parseDragData(active.id, activeData);

      // Early return if we couldn't parse a valid library ID
      // This handles edge cases and provides defensive programming
      if (Number.isNaN(contentId) || Number.isNaN(fromLibraryId)) {
        return;
      }

      const overId = over?.id ? String(over.id) : null;
      const parsedLibraryId = parseLibraryTargetId(overId);
      const toLibraryId = parsedLibraryId ?? fromLibraryId;

      try {
        if (fromLibraryId === toLibraryId) {
          // Holding Alt temporarily disables same-library content reordering.
          if (isAltPressedRef.current) {
            return;
          }

          if (!onReorderContent) return;

          const libraryContents = sortedContentsByLibrary.get(fromLibraryId) ?? [];
          const { selectedContentIds, selectionScope } = useSelectionStore.getState();
          const orderedSelectedContentIds = selectionScope === "content-list" ? selectedContentIds : [];
          const sortableIndexById = new Map<string, number>();
          for (let index = 0; index < libraryContents.length; index += 1) {
            const content = libraryContents[index];
            sortableIndexById.set(`${content.id}-${fromLibraryId}`, index);
          }
          const activeSortableId = String(active.id);
          const activeIndex = sortableIndexById.get(activeSortableId) ?? -1;

          if (activeIndex === -1) return;

          const activeContent = libraryContents[activeIndex];
          if (!activeContent) return;

          const reorderSelection = resolveSameLibraryReorderSelection(
            libraryContents,
            contentId,
            orderedSelectedContentIds,
          );
          if (!reorderSelection) {
            return;
          }

          const draggedIndices = reorderSelection.draggedContentIds
            .map((draggedContentId) => sortableIndexById.get(`${draggedContentId}-${fromLibraryId}`))
            .filter((index): index is number => index != null)
            .sort((a, b) => a - b);
          if (draggedIndices.length === 0) {
            return;
          }

          const lastDraggedIndex = draggedIndices[draggedIndices.length - 1]!;
          const draggedIndexSet = new Set(draggedIndices);

          const dropPlacementState = useProjectedDropPlacementStore.getState();
          const projectedPlacement = dropPlacementState.getProjectedDropPlacement(fromLibraryId);
          const hasProjectedPlacement = projectedPlacement?.activeSortableId === activeSortableId;
          let insertionIndex: number | null = null;

          if (hasProjectedPlacement && projectedPlacement) {
            insertionIndex = projectedPlacement.insertionIndex;
          } else {
            if (!over || active.id === over.id) return;
            const overSortableIdCandidate = String(over.id);
            if (overSortableIdCandidate.startsWith("library-") || !overSortableIdCandidate.includes("-")) {
              return;
            }
            const overIndex = sortableIndexById.get(overSortableIdCandidate) ?? -1;
            if (overIndex === -1 || draggedIndexSet.has(overIndex)) return;
            insertionIndex = overIndex > lastDraggedIndex ? overIndex + 1 : overIndex;
          }

          if (insertionIndex === null) return;

          const reorderResolution = resolveSameLibraryReorder(
            libraryContents,
            activeContent.id,
            orderedSelectedContentIds,
            insertionIndex,
          );
          if (!reorderResolution) {
            return;
          }

          const updatedContents = reorderResolution.updatedContents;
          const orderChanged = updatedContents.some(
            (content, index) =>
              content.id !== libraryContents[index]?.id || content.position !== libraryContents[index]?.position,
          );
          if (!orderChanged) {
            return;
          }

          // Use single RAF with state lock to prevent duplicate calls.
          // queueMicrotask ensures DnD Kit sensor cleanup completes before we schedule the callback.
          if (isReorderingRef.current) return;
          isReorderingRef.current = true;
          queueMicrotask(() => {
            requestAnimationFrame(() => {
              try {
                onReorderContent(fromLibraryId, updatedContents);
              } finally {
                isReorderingRef.current = false;
              }
            });
          });
          return;
        } else if (over) {
          if (!isAltPressedRef.current) return;
          const { selectedContentIds, selectionScope } = useSelectionStore.getState();
          const dragContentIds =
            selectionScope === "content-list" ?
              resolveMoveTargetContentIds(contentId, selectedContentIds)
            : [contentId];

          // Different library - trigger move in background so drag cleanup is immediate.
          void Promise.resolve()
            .then(() => onMoveContent(dragContentIds, fromLibraryId, toLibraryId))
            .catch((error) => {
              console.error("[LibraryDndContext] Cross-library move failed:", error);
              const message = error instanceof Error ? error.message : String(error);
              onMoveError?.(t("contentList.failedToMove", { message }));
            });
        }
      } catch (error) {
        // The store's moveContentBetweenLibraries will handle error state.
        console.error("[LibraryDndContext] Drag operation failed:", error);
        const message = error instanceof Error ? error.message : String(error);
        onMoveError?.(t("contentList.dragFailed", { message }));
      }
    },
    [
      onMoveContent,
      onMoveError,
      onReorderLibraries,
      onReorderContent,
      libraries,
      sortedContentsByLibrary,
      parseLibraryTargetId,
      setActiveDragType,
      setDraggingCursor,
    ],
  );

  /**
   * Custom collision detection for cross-library drag and drop
   *
   * Strategy:
   * 1. For content drag: prefer content-item targets, then library targets
   * 2. For library drag: keep native pointer/rect behavior
   * 3. Use rectIntersection as fallback when pointer is in row gaps
   * 4. For library-zone fallback, choose closest zone by Euclidean distance
   *
   * Distance calculation:
   * - Uses Euclidean distance considering both X and Y coordinates
   * - This ensures accurate selection when libraries are at different vertical positions
   * - Previous implementation only considered horizontal distance, which could cause
   *   incorrect selection when libraries had equal horizontal center but different Y positions
   */
  const customCollisionDetection: CollisionDetection = useCallback(
    (args) => {
      const { pointerCoordinates, droppableRects } = args;
      const activeType = args.active.data.current?.type;
      const isContentDrag = activeType === "content";
      const activeId = String(args.active.id);
      const activeLibraryDragId = !isContentDrag ? parseLibraryTargetId(activeId) : null;
      const activeSourceLibraryId = (() => {
        if (activeId.includes("-")) {
          const parts = activeId.split("-");
          const parsed = Number(parts[parts.length - 1]);
          return Number.isNaN(parsed) ? null : parsed;
        }
        const dataLibraryId = Number(args.active.data.current?.libraryId);
        return Number.isNaN(dataLibraryId) ? null : dataLibraryId;
      })();

      // Pointer collisions are the most precise, use them first.
      const pointerCollisions = pointerWithin(args);

      const pointerLibraryDroppables = pointerCollisions.filter((collision) => {
        const id = String(collision.id);
        return isExplicitLibraryTargetId(id);
      });
      const pointerLibraryReorderDroppables = pointerCollisions.filter((collision) => {
        if (!isExplicitLibraryTargetId(String(collision.id))) {
          return false;
        }
        const targetLibraryId = parseLibraryTargetId(String(collision.id));
        return targetLibraryId !== null && targetLibraryId !== activeLibraryDragId;
      });

      const pointerContentDroppables = pointerCollisions.filter((collision) => {
        const id = String(collision.id);
        return id.includes("-") && !id.startsWith("library-");
      });

      const isAltPressed = isAltPressedRef.current;
      const getNearestLibraryFallbackCollision = () => {
        if (!pointerCoordinates) {
          return [] as { id: string }[];
        }

        const libraryTargets = Array.from(droppableRects.entries())
          .map(([id, rect]) => ({ id: String(id), rect, parsedLibraryId: parseLibraryTargetId(String(id)) }))
          .filter((target) => isExplicitLibraryTargetId(target.id))
          .filter((target) => target.parsedLibraryId !== null) as Array<{
          id: string;
          rect: { left: number; right: number; top: number; bottom: number };
          parsedLibraryId: number;
        }>;

        if (libraryTargets.length === 0) {
          return [] as { id: string }[];
        }

        const verticalBandTargets = libraryTargets.filter(
          ({ rect }) => pointerCoordinates.y >= rect.top && pointerCoordinates.y <= rect.bottom,
        );
        if (verticalBandTargets.length === 0) {
          return [] as { id: string }[];
        }

        verticalBandTargets.sort((a, b) => {
          const aDx =
            pointerCoordinates.x < a.rect.left ? a.rect.left - pointerCoordinates.x
            : pointerCoordinates.x > a.rect.right ? pointerCoordinates.x - a.rect.right
            : 0;
          const bDx =
            pointerCoordinates.x < b.rect.left ? b.rect.left - pointerCoordinates.x
            : pointerCoordinates.x > b.rect.right ? pointerCoordinates.x - b.rect.right
            : 0;
          const aDy =
            pointerCoordinates.y < a.rect.top ? a.rect.top - pointerCoordinates.y
            : pointerCoordinates.y > a.rect.bottom ? pointerCoordinates.y - a.rect.bottom
            : 0;
          const bDy =
            pointerCoordinates.y < b.rect.top ? b.rect.top - pointerCoordinates.y
            : pointerCoordinates.y > b.rect.bottom ? pointerCoordinates.y - b.rect.bottom
            : 0;
          const aDistSq = aDx * aDx + aDy * aDy;
          const bDistSq = bDx * bDx + bDy * bDy;

          return aDistSq - bDistSq;
        });

        return [{ id: verticalBandTargets[0]!.id }];
      };

      if (isContentDrag && isAltPressed && pointerLibraryDroppables.length > 0) {
        const crossLibraryPointerTargets = pointerLibraryDroppables.filter((collision) => {
          const parsed = parseLibraryTargetId(String(collision.id));
          if (Number.isNaN(parsed) || activeSourceLibraryId == null) return false;
          return parsed !== activeSourceLibraryId;
        });
        return crossLibraryPointerTargets.length > 0 ? crossLibraryPointerTargets : pointerLibraryDroppables;
      }

      if (isContentDrag && !isAltPressed && pointerContentDroppables.length > 0) {
        const sameLibraryContent = pointerContentDroppables.filter((collision) => {
          const id = String(collision.id);
          if (id.startsWith("library-")) return false;
          const lastHyphenIdx = id.lastIndexOf("-");
          if (lastHyphenIdx === -1) return true;
          const contentLibraryId = Number(id.slice(lastHyphenIdx + 1));
          return Number.isNaN(contentLibraryId) || contentLibraryId === activeSourceLibraryId;
        });
        if (sameLibraryContent.length > 0) return sameLibraryContent;
      }

      // For library reorder, ignore collisions that only point back to the active item.
      if (!isContentDrag && pointerLibraryReorderDroppables.length > 0) {
        return pointerLibraryReorderDroppables;
      }

      // Pointer can be in row gaps; rect intersection keeps sorting stable in those gaps.
      const rectCollisions = rectIntersection(args);
      const rectContentDroppables = rectCollisions.filter((collision) => {
        const id = String(collision.id);
        return id.includes("-") && !id.startsWith("library-");
      });

      if (isContentDrag && !isAltPressed && rectContentDroppables.length > 0) {
        const sameLibraryContent = rectContentDroppables.filter((collision) => {
          const id = String(collision.id);
          if (id.startsWith("library-")) return false;
          const lastHyphenIdx = id.lastIndexOf("-");
          if (lastHyphenIdx === -1) return true;
          const contentLibraryId = Number(id.slice(lastHyphenIdx + 1));
          return Number.isNaN(contentLibraryId) || contentLibraryId === activeSourceLibraryId;
        });
        if (sameLibraryContent.length > 0) return sameLibraryContent;
      }

      // When pointer is in a same-library row gap, it may only hit the library
      // zone while the dragged rect still intersects nearby content rows.
      // Keep library fallback after rect-content fallback to preserve reorder.
      if (isContentDrag && pointerLibraryDroppables.length > 0) {
        if (!isAltPressed) {
          const sameLibraryDroppables = pointerLibraryDroppables.filter((collision) => {
            const targetLibraryId = parseLibraryTargetId(String(collision.id));
            return targetLibraryId !== null && targetLibraryId === activeSourceLibraryId;
          });
          if (sameLibraryDroppables.length > 0) return sameLibraryDroppables;
        } else {
          return pointerLibraryDroppables;
        }
      }

      if (isContentDrag && isAltPressed) {
        const nearestLibraryFallbackCollision = getNearestLibraryFallbackCollision().filter((collision) => {
          const targetLibraryId = parseLibraryTargetId(String(collision.id));
          return targetLibraryId !== null && targetLibraryId !== activeSourceLibraryId;
        });
        if (nearestLibraryFallbackCollision.length > 0) {
          return nearestLibraryFallbackCollision;
        }
      }

      if (isContentDrag && pointerCollisions.length > 0 && !isAltPressed) {
        const sameLibraryCollisions = pointerCollisions.filter((collision) => {
          const id = String(collision.id);
          if (id.startsWith("library-")) {
            const targetLibraryId = parseLibraryTargetId(id);
            return targetLibraryId !== null && targetLibraryId === activeSourceLibraryId;
          }
          const lastHyphenIdx = id.lastIndexOf("-");
          if (lastHyphenIdx === -1) return true;
          const contentLibraryId = Number(id.slice(lastHyphenIdx + 1));
          return Number.isNaN(contentLibraryId) || contentLibraryId === activeSourceLibraryId;
        });
        if (sameLibraryCollisions.length > 0) return sameLibraryCollisions;
      }

      if (!isContentDrag) {
        const nearestLibraryFallbackCollision = getNearestLibraryFallbackCollision();
        if (nearestLibraryFallbackCollision.length > 0) {
          return nearestLibraryFallbackCollision;
        }
      }

      // Filter to only library droppable zones
      const libraryRectCollisions = rectCollisions.filter((collision) => {
        const id = String(collision.id);
        return id.startsWith("library-");
      });

      if (libraryRectCollisions.length > 0) {
        // Find the closest library droppable using Euclidean distance
        // This considers both X and Y coordinates for better accuracy when libraries
        // are stacked vertically (common UI pattern)
        if (pointerCoordinates) {
          // Get rects from droppableRects Map
          const validCollisions = libraryRectCollisions.filter((c) => droppableRects.get(c.id) != null);

          if (validCollisions.length > 0) {
            validCollisions.sort((a, b) => {
              const aRect = droppableRects.get(a.id)!;
              const bRect = droppableRects.get(b.id)!;

              // Calculate center points for both libraries (considering both X and Y)
              const aCenter = { x: (aRect.left + aRect.right) / 2, y: (aRect.top + aRect.bottom) / 2 };
              const bCenter = { x: (bRect.left + bRect.right) / 2, y: (bRect.top + bRect.bottom) / 2 };

              // Compare squared Euclidean distances to avoid sqrt cost.
              const aDx = pointerCoordinates.x - aCenter.x;
              const aDy = pointerCoordinates.y - aCenter.y;
              const bDx = pointerCoordinates.x - bCenter.x;
              const bDy = pointerCoordinates.y - bCenter.y;
              const aDistSq = aDx * aDx + aDy * aDy;
              const bDistSq = bDx * bDx + bDy * bDy;

              return aDistSq - bDistSq;
            });

            // Return only the closest library droppable
            return [validCollisions[0]];
          }
        }

        return libraryRectCollisions;
      }

      return rectCollisions.length > 0 ? rectCollisions : [];
    },
    [isExplicitLibraryTargetId, parseLibraryTargetId],
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={customCollisionDetection}
      autoScroll={{
        canScroll: (container: HTMLElement) => {
          if (isAltPressedRef.current && activeDragType === "content" && "contentScroll" in container.dataset) {
            return false;
          }
        },
      }}
      onDragStart={(event) => {
        useProjectedLibraryReorderStore.getState().clearProjectedLibraryReorderPlacement();
        const activeData = event.active.data.current as { type?: string; libraryId?: number } | undefined;
        setActiveDragType(activeData?.type ?? null);
        if (activeData?.type === "content") {
          const { contentId, libraryId: sourceLibraryId } = parseDragData(event.active.id, activeData);
          const { selectedContentIds, selectionScope } = useSelectionStore.getState();
          const draggedContentIds =
            selectionScope === "content-list" ?
              resolveMoveTargetContentIds(contentId, selectedContentIds)
            : [contentId];
          useContentDragSelectionStore.getState().beginDrag(sourceLibraryId, draggedContentIds);
        } else {
          useContentDragSelectionStore.getState().clearDrag();
        }
        setDraggingCursor(true);
      }}
      onDragMove={(event) => {
        const activeData = event.active.data.current as { type?: string; libraryId?: number } | undefined;
        if (activeData?.type !== "content") {
          useContentDragSelectionStore.getState().clearDrag();
          return;
        }

        const targetLibraryId = parseLibraryTargetId(event.over?.id ? String(event.over.id) : null);
        useContentDragSelectionStore.getState().updateTargetLibraryId(targetLibraryId);
      }}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        useProjectedLibraryReorderStore.getState().clearProjectedLibraryReorderPlacement();
        useContentDragSelectionStore.getState().clearDrag();
        setActiveDragType(null);
        setDraggingCursor(false);
      }}
      modifiers={[
        // Keep drag movement scoped to the nearest scrollable container while
        // still allowing DnD Kit to auto-scroll that container at the edges.
        restrictToFirstScrollableAncestor,
      ]}
    >
      {children}
    </DndContext>
  );
};
