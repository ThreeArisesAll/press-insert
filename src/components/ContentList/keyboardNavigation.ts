/**
 * Pure helpers for ContentList keyboard navigation.
 *
 * The ContentList's `handleGlobalKeyDown` historically mixed 5 navigation
 * directions (ArrowUp/Down, Home/End, PageUp/Down) with two selection
 * modes (single vs shift-range) inside a single ~170-line switch block.
 * This module extracts the per-case logic into pure functions that take
 * the current selection state and return a decision the caller applies.
 *
 * Keeping these helpers pure means:
 * - We can unit-test every direction/mode combination without rendering React
 * - The ContentList component shrinks to thin call sites, dropping the
 *   cyclomatic complexity from ~30 to ~10
 * - Adding a new navigation direction is a one-line addition to the enum
 *   and switch, with no risk of forgetting the range/single branch
 */

import type { Content, ContentId } from "../../types";

/**
 * Direction the user is asking the selection to move.
 *
 * - `first` / `last`: jump to the first/last row, no wrap, no anchor dependency
 * - `prev` / `next`: step by one row, wrap at boundaries
 * - `prevPage` / `nextPage`: jump by `pageJumpSize` rows, clamp at boundaries
 *   (PageUp/PageDown do not wrap)
 */
export type NavigationDirection = "first" | "last" | "prev" | "next" | "left" | "right" | "prevPage" | "nextPage";

/**
 * Pure: compute the target index for a navigation direction.
 *
 * Returns `null` when the list is empty (no navigation possible).
 *
 * When `columns === 1` (single-column list, default):
 * - `prev` / `next` step by ±1 with wrap-around.
 * When `columns > 1` (e.g. 2-column split card grid):
 * - `left` / `right` step by ±1 across grid cells with wrap-around.
 * - `prev` / `next` step vertically by ±columns across rows, wrapping within the same column.
 */
export function resolveNavigationTarget(
  currentIndex: number,
  direction: NavigationDirection,
  total: number,
  pageJumpSize: number,
  columns = 1,
): number | null {
  if (total === 0) return null;

  const colCount = Number.isInteger(columns) && columns > 1 ? columns : 1;

  switch (direction) {
    case "first":
      return 0;
    case "last":
      return total - 1;
    case "left":
      return currentIndex === -1 ? total - 1 : (currentIndex - 1 + total) % total;
    case "right":
      return currentIndex === -1 ? 0 : (currentIndex + 1) % total;
    case "prev": {
      if (currentIndex === -1) return total - 1;
      if (colCount === 1) return (currentIndex - 1 + total) % total;
      if (currentIndex - colCount >= 0) return currentIndex - colCount;
      // Wrap vertically to the last row in the same column (clamped if last row is short).
      const col = currentIndex % colCount;
      const lastRowStart = Math.floor((total - 1) / colCount) * colCount;
      const candidate = lastRowStart + col;
      return candidate < total ? candidate : Math.max(0, candidate - colCount);
    }
    case "next": {
      if (currentIndex === -1) return 0;
      if (colCount === 1) return (currentIndex + 1) % total;
      if (currentIndex + colCount < total) return currentIndex + colCount;
      // Wrap vertically to the first row in the same column.
      const col = currentIndex % colCount;
      return col < total ? col : 0;
    }
    case "prevPage":
      return currentIndex === -1 ? 0 : Math.max(0, currentIndex - pageJumpSize);
    case "nextPage":
      return currentIndex === -1 ?
          Math.min(total - 1, pageJumpSize - 1)
        : Math.min(total - 1, currentIndex + pageJumpSize);
  }
}

export type SelectionMode = "single" | "range";

export interface PlanSelectionInput {
  direction: NavigationDirection;
  shift: boolean;
  /** Currently selected (anchor) content ID, or null when nothing is selected. */
  currentSelectedContentId: number | null;
  /** Current keyboard focus ID, used for shift+arrow range extension. */
  currentFocusContentId: number | null;
  /** Lookup from content ID to its current index in the sorted list. */
  contentIdToSortedIndex: ReadonlyMap<number, number>;
  /** Sorted list of content rows shown in the UI. */
  sortedContents: ReadonlyArray<Content>;
  /** PageUp/PageDown step size. */
  pageJumpSize: number;
  /** Number of grid columns (1 for single-column list, 2 for split card grid). */
  columns?: number;
}

export interface PlanSelectionOutput {
  /** ID of the row the selection should land on. */
  targetId: ContentId;
  /** Whether to apply a single-selection or shift-range selection update. */
  mode: SelectionMode;
}

export function planSelectionAction(input: PlanSelectionInput): PlanSelectionOutput | null {
  const {
    direction,
    shift,
    currentSelectedContentId,
    currentFocusContentId,
    contentIdToSortedIndex,
    sortedContents,
    pageJumpSize,
    columns = 1,
  } = input;

  const total = sortedContents.length;
  if (total === 0) return null;

  const currentIndex =
    currentSelectedContentId !== null ? (contentIdToSortedIndex.get(currentSelectedContentId) ?? -1) : -1;
  const focusIndex =
    currentFocusContentId !== null ? (contentIdToSortedIndex.get(currentFocusContentId) ?? currentIndex) : currentIndex;

  // Match the original switch: plain navigation uses currentIndex; shift+nav
  // uses focusIndex only when an anchor exists and focus resolves to a valid
  // row. Otherwise fall back to currentIndex so stale focus IDs (left over
  // from prior interactions) do not perturb the result.
  const canUseFocus = shift && currentSelectedContentId !== null && focusIndex !== -1;
  const baseIndex = canUseFocus ? focusIndex : currentIndex;

  const targetIndex = resolveNavigationTarget(baseIndex, direction, total, pageJumpSize, columns);
  if (targetIndex === null) return null;

  const targetId = sortedContents[targetIndex].id;

  return { targetId, mode: canUseFocus ? "range" : "single" };
}
