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
export type NavigationDirection = "first" | "last" | "prev" | "next" | "prevPage" | "nextPage";

/**
 * Pure: compute the target index for a navigation direction.
 *
 * Returns `null` when the list is empty (no navigation possible).
 *
 * When `currentIndex` is `-1` (the caller has no current row) the function
 * returns the first sensible position for that direction:
 * - `first`  → 0
 * - `last`   → total - 1
 * - `prev`   → total - 1   (treats "no current" as "go to last")
 * - `next`   → 0           (treats "no current" as "go to first")
 * - `prevPage` → 0
 * - `nextPage` → min(total - 1, pageJumpSize - 1)
 *
 * `prev` / `next` wrap around the list. `prevPage` / `nextPage` clamp
 * to the start / end. This mirrors the historical behavior of the
 * ContentList's switch cases.
 */
export function resolveNavigationTarget(
  currentIndex: number,
  direction: NavigationDirection,
  total: number,
  pageJumpSize: number,
): number | null {
  if (total === 0) return null;

  switch (direction) {
    case "first":
      return 0;
    case "last":
      return total - 1;
    case "prev":
      return currentIndex === -1 ? total - 1 : (currentIndex - 1 + total) % total;
    case "next":
      return currentIndex === -1 ? 0 : (currentIndex + 1) % total;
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
}

export interface PlanSelectionOutput {
  /** ID of the row the selection should land on. */
  targetId: ContentId;
  /** Whether to apply a single-selection or shift-range selection update. */
  mode: SelectionMode;
}

/**
 * Pure: decide which row the selection should land on and whether to apply
 * a single or range update. The caller applies the result.
 *
 * The base index used for navigation is `currentIndex` for plain (non-shift)
 * navigation and `focusIndex` for shift+nav — this matches the historical
 * ContentList switch, where non-shift cases only consulted
 * `currentSelectedContentId` and shift cases consulted the focus ID.
 *
 * Range mode is only chosen when ALL of these hold:
 * - `shift` is pressed
 * - there is an existing anchor (`currentSelectedContentId !== null`)
 * - the focus index resolves to a valid row in the sorted list
 *
 * This preserves the historical ContentList behavior: shift+arrow with no
 * anchor (or with an invalid focus) collapses to a single selection at the
 * resolved target, instead of producing an empty range. The single fallback
 * is computed from `currentIndex`, not `focusIndex`, mirroring the
 * original code.
 *
 * Returns `null` when the sorted list is empty (nothing to navigate to).
 */
export function planSelectionAction(input: PlanSelectionInput): PlanSelectionOutput | null {
  const {
    direction,
    shift,
    currentSelectedContentId,
    currentFocusContentId,
    contentIdToSortedIndex,
    sortedContents,
    pageJumpSize,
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

  const targetIndex = resolveNavigationTarget(baseIndex, direction, total, pageJumpSize);
  if (targetIndex === null) return null;

  const targetId = sortedContents[targetIndex].id;

  return { targetId, mode: canUseFocus ? "range" : "single" };
}
