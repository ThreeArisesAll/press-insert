/**
 * DroppableLibraryZone - A droppable zone wrapper for each library
 *
 * This component wraps each library and makes it a valid drop target for
 * content items being dragged from other libraries. It provides visual
 * feedback when content is being dragged over the zone.
 *
 * The zone ID follows the pattern "library-{libraryId}" to identify
 * which library is the drop target.
 *
 * Features:
 * - Visual feedback for valid/invalid drop targets
 * - Loading state during content move operations
 * - Error state with message display
 * - Accessibility support with ARIA attributes
 *
 * @example
 * ```tsx
 * <DroppableLibraryZone
 *   libraryId={1}
 *   isLoading={isMoving}
 *   errorMessage={error}
 * >
 *   <LibraryContent />
 * </DroppableLibraryZone>
 * ```
 */

import React from "react";
import { useDroppable } from "@dnd-kit/core";
import { useI18n } from "../i18n";

/**
 * Props for the DroppableLibraryZone component
 *
 * @property libraryId - The unique identifier of the library this zone represents
 * @property children - React nodes to be rendered inside the droppable zone
 * @property isDraggingOver - Optional external control for drag state styling.
 *                            When true, shows visual feedback indicating the zone
 *                            is a valid drop target. Defaults to internal DnD state.
 * @property isLoading - When true, shows loading spinner overlay during move operations
 * @property errorMessage - Error message to display when move operation fails
 */
interface DroppableLibraryZoneProps {
  /** The unique identifier of the library this zone represents */
  libraryId: number;
  /** React nodes to be rendered inside the droppable zone */
  children: React.ReactNode;
  /**
   * Optional external control for drag state styling
   * When true, shows visual feedback indicating the zone is a valid drop target
   * Defaults to internal DnD state if not provided
   */
  isDraggingOver?: boolean;
  /** When true, shows loading spinner overlay during move operations */
  isLoading?: boolean;
  /** Error message to display when move operation fails */
  errorMessage?: string | null;
}

export const DroppableLibraryZone: React.FC<DroppableLibraryZoneProps> = ({
  libraryId,
  children,
  isDraggingOver: externalIsDraggingOver,
  isLoading = false,
  errorMessage = null,
}) => {
  const { t } = useI18n();
  const { setNodeRef, isOver } = useDroppable({
    id: `library-${libraryId}`,
    data: {
      libraryId,
    },
  });

  // Allow external control of drag state for more flexible styling
  const isDraggingOver = externalIsDraggingOver ?? isOver;

  // Determine the appropriate CSS classes based on state
  const getStateClassName = (): string => {
    const baseClasses = "relative rounded-lg transition-all duration-200";

    if (errorMessage) {
      return `${baseClasses} droppable-zone droppable-zone--invalid`;
    }
    if (isLoading) {
      return `${baseClasses} droppable-zone drag-loading`;
    }
    if (isDraggingOver) {
      return `${baseClasses} droppable-zone droppable-zone--can-drop`;
    }
    return `${baseClasses} droppable-zone droppable-zone--idle`;
  };

  // Get ARIA attribute for accessibility
  const getAriaDropEffect = (): "move" | "none" => {
    if (errorMessage || isLoading) {
      return "none";
    }
    return "move";
  };

  return (
    <div
      ref={setNodeRef}
      className={getStateClassName()}
      data-library-zone={libraryId}
      aria-dropeffect={getAriaDropEffect()}
      aria-label={`Library ${libraryId}`}
    >
      {/* Main content */}
      {children}

      {/* Loading spinner */}
      {isLoading && <div className="drag-loading__spinner" aria-label={t("contentList.moving")} />}

      {/* Error message */}
      {errorMessage && (
        <div className="drag-error__message" role="alert" aria-live="polite">
          {errorMessage}
        </div>
      )}
    </div>
  );
};
