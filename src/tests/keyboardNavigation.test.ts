/**
 * Tests for ContentList keyboard navigation pure helpers.
 *
 * These cover `resolveNavigationTarget` (index math) and
 * `planSelectionAction` (selection-mode decision) extracted from
 * ContentList.handleGlobalKeyDown. Keeping the helpers pure means we can
 * test every direction × mode combination without rendering React.
 */

import { describe, expect, it } from "vitest";
import {
  planSelectionAction,
  resolveNavigationTarget,
  type NavigationDirection,
} from "../components/ContentList/keyboardNavigation";
import type { Content } from "../types";

const PAGE_JUMP_SIZE = 10;

function makeContent(id: number): Content {
  return {
    id,
    rapid_id: id,
    library_id: 1,
    content_type: "text",
    text_value: `text-${id}`,
    image_path: null,
    video_path: null,
    audio_path: null,
    note_text: null,
    tags: [],
    is_starred: false,
    position: id,
    created_at: 1,
    updated_at: 1,
  };
}

function makeContents(count: number): Content[] {
  return Array.from({ length: count }, (_, index) => makeContent(index + 1));
}

function makeMap(contents: Content[]): ReadonlyMap<number, number> {
  return new Map(contents.map((content, index) => [content.id, index]));
}

const ALL_DIRECTIONS: NavigationDirection[] = ["first", "last", "prev", "next", "prevPage", "nextPage"];

describe("resolveNavigationTarget", () => {
  it("returns null when the list is empty for any direction", () => {
    for (const direction of ALL_DIRECTIONS) {
      expect(resolveNavigationTarget(-1, direction, 0, PAGE_JUMP_SIZE)).toBeNull();
      expect(resolveNavigationTarget(0, direction, 0, PAGE_JUMP_SIZE)).toBeNull();
    }
  });

  describe("first / last (no wrap, anchor-independent)", () => {
    it("always returns index 0 for 'first'", () => {
      expect(resolveNavigationTarget(-1, "first", 5, PAGE_JUMP_SIZE)).toBe(0);
      expect(resolveNavigationTarget(0, "first", 5, PAGE_JUMP_SIZE)).toBe(0);
      expect(resolveNavigationTarget(3, "first", 5, PAGE_JUMP_SIZE)).toBe(0);
      expect(resolveNavigationTarget(4, "first", 5, PAGE_JUMP_SIZE)).toBe(0);
    });

    it("always returns last index for 'last'", () => {
      expect(resolveNavigationTarget(-1, "last", 5, PAGE_JUMP_SIZE)).toBe(4);
      expect(resolveNavigationTarget(0, "last", 5, PAGE_JUMP_SIZE)).toBe(4);
      expect(resolveNavigationTarget(3, "last", 5, PAGE_JUMP_SIZE)).toBe(4);
    });
  });

  describe("prev / next (wrap around)", () => {
    it("wraps from last to first on 'next'", () => {
      expect(resolveNavigationTarget(3, "next", 5, PAGE_JUMP_SIZE)).toBe(4);
      expect(resolveNavigationTarget(4, "next", 5, PAGE_JUMP_SIZE)).toBe(0);
    });

    it("wraps from first to last on 'prev'", () => {
      expect(resolveNavigationTarget(0, "prev", 5, PAGE_JUMP_SIZE)).toBe(4);
      expect(resolveNavigationTarget(3, "prev", 5, PAGE_JUMP_SIZE)).toBe(2);
    });

    it("treats currentIndex -1 as 'go to last' for 'prev' and 'go to first' for 'next'", () => {
      expect(resolveNavigationTarget(-1, "prev", 5, PAGE_JUMP_SIZE)).toBe(4);
      expect(resolveNavigationTarget(-1, "next", 5, PAGE_JUMP_SIZE)).toBe(0);
    });
  });

  describe("prevPage / nextPage (clamp, no wrap)", () => {
    it("clamps to start on 'prevPage'", () => {
      expect(resolveNavigationTarget(2, "prevPage", 20, PAGE_JUMP_SIZE)).toBe(0);
      expect(resolveNavigationTarget(8, "prevPage", 20, PAGE_JUMP_SIZE)).toBe(0);
      expect(resolveNavigationTarget(15, "prevPage", 20, PAGE_JUMP_SIZE)).toBe(5);
    });

    it("clamps to end on 'nextPage' (no wrap from last)", () => {
      expect(resolveNavigationTarget(15, "nextPage", 20, PAGE_JUMP_SIZE)).toBe(19);
      expect(resolveNavigationTarget(0, "nextPage", 20, PAGE_JUMP_SIZE)).toBe(10);
      expect(resolveNavigationTarget(19, "nextPage", 20, PAGE_JUMP_SIZE)).toBe(19);
    });

    it("uses pageJumpSize-1 as fallback when currentIndex is -1", () => {
      expect(resolveNavigationTarget(-1, "prevPage", 20, PAGE_JUMP_SIZE)).toBe(0);
      expect(resolveNavigationTarget(-1, "nextPage", 20, PAGE_JUMP_SIZE)).toBe(9);
    });

    it("treats pageJumpSize larger than total gracefully", () => {
      expect(resolveNavigationTarget(0, "nextPage", 3, 10)).toBe(2);
      expect(resolveNavigationTarget(0, "prevPage", 3, 10)).toBe(0);
    });
  });
});

describe("planSelectionAction", () => {
  const contents = makeContents(5);
  const contentIdToSortedIndex = makeMap(contents);

  it("returns null when the sorted list is empty", () => {
    const result = planSelectionAction({
      direction: "next",
      shift: false,
      currentSelectedContentId: null,
      currentFocusContentId: null,
      contentIdToSortedIndex: new Map(),
      sortedContents: [],
      pageJumpSize: PAGE_JUMP_SIZE,
    });
    expect(result).toBeNull();
  });

  describe("single selection (no shift)", () => {
    it("returns single mode for 'first' regardless of anchor", () => {
      const result = planSelectionAction({
        direction: "first",
        shift: false,
        currentSelectedContentId: 3,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });

    it("returns single mode for 'next' when no anchor exists", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: false,
        currentSelectedContentId: null,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });

    it("returns single mode for 'prevPage' clamped to start", () => {
      const result = planSelectionAction({
        direction: "prevPage",
        shift: false,
        currentSelectedContentId: 3,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });
  });

  describe("range selection (shift + anchor + valid focus)", () => {
    it("returns range mode for 'next' with shift and valid anchor", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: true,
        currentSelectedContentId: 2,
        currentFocusContentId: 2,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 3, mode: "range" });
    });

    it("uses focus index when focus is ahead of selection (shift+arrow on focus row)", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: true,
        currentSelectedContentId: 1,
        currentFocusContentId: 3,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 4, mode: "range" });
    });

    it("uses currentIndex as focus fallback when focus is invalid (out-of-list id)", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: true,
        currentSelectedContentId: 1,
        currentFocusContentId: 999,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      // focus 999 → -1, but fallback to currentIndex 0 → focusIndex 0 (valid) → next → index 1 → range
      expect(result).toEqual({ targetId: 2, mode: "range" });
    });

    it("falls back to single when focus is invalid AND anchor is invalid", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: true,
        currentSelectedContentId: 999,
        currentFocusContentId: 999,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      // both 999 → both -1 → next from -1 → index 0 → single
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });

    it("returns range mode for 'last' with shift and valid anchor", () => {
      const result = planSelectionAction({
        direction: "last",
        shift: true,
        currentSelectedContentId: 2,
        currentFocusContentId: 2,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 5, mode: "range" });
    });
  });

  describe("shift without anchor (no current selection)", () => {
    it("falls back to single when shift+nav is pressed with no anchor", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: true,
        currentSelectedContentId: null,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });

    it("falls back to single for 'last' with shift and no anchor", () => {
      const result = planSelectionAction({
        direction: "last",
        shift: true,
        currentSelectedContentId: null,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 5, mode: "single" });
    });
  });

  describe("stale id handling (content removed from list)", () => {
    it("treats stale currentSelectedContentId as -1 (no anchor)", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: true,
        currentSelectedContentId: 999,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      // currentIndex -1, focusIndex -1 → next from -1 → index 0
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });
  });

  describe("wrap-around parity with original switch", () => {
    it("'next' wraps from last to first", () => {
      const result = planSelectionAction({
        direction: "next",
        shift: false,
        currentSelectedContentId: 5,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });

    it("'prev' wraps from first to last", () => {
      const result = planSelectionAction({
        direction: "prev",
        shift: false,
        currentSelectedContentId: 1,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 5, mode: "single" });
    });

    it("'nextPage' from last clamps to last (no wrap)", () => {
      const result = planSelectionAction({
        direction: "nextPage",
        shift: false,
        currentSelectedContentId: 5,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 5, mode: "single" });
    });

    it("'prevPage' from first clamps to first (no wrap)", () => {
      const result = planSelectionAction({
        direction: "prevPage",
        shift: false,
        currentSelectedContentId: 1,
        currentFocusContentId: null,
        contentIdToSortedIndex,
        sortedContents: contents,
        pageJumpSize: PAGE_JUMP_SIZE,
      });
      expect(result).toEqual({ targetId: 1, mode: "single" });
    });
  });
});
