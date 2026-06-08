/**
 * Unit tests for content placement utilities
 *
 * Tests cover:
 * - calculateNewContentId: Rapid ID recalculation for cross-library moves
 * - isContentIdUnique: Rapid ID uniqueness validation
 * - calculatePosition: Position calculation for starred/non-starred content
 * - shiftPositions: Position shifting for content insertion
 * - normalizePositions: Position normalization after moves
 *
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect } from "vitest";
import {
  calculateNewContentId,
  isContentIdUnique,
  calculatePosition,
  shiftPositions,
  normalizePositions,
  repositionContentsAfterStarToggle,
  insertContentWithPositionShift,
} from "../utils/contentPlacement";
import type { Content } from "../types";

// ============================================================================
// Test Data Factories
// ============================================================================

/**
 * Creates a mock Content object for testing
 */
function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? asContentId(1),
    library_id: overrides?.library_id ?? asLibraryId(1),
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test text",
    file_path: overrides?.file_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

/**
 * Creates an array of mock contents with sequential IDs
 */
function createMockContents(count: number, libraryId: number = 1): Content[] {
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  return Array.from({ length: count }, (_, i) => createMockContent({ id: i + 1, library_id: libraryId, position: i }));
}

// ============================================================================
// calculateNewContentId Tests
// ============================================================================

describe("calculateNewContentId", () => {
  it("should return 1 for an empty library", () => {
    const result = calculateNewContentId([]);
    expect(result).toBe(1);
  });

  it("should return max ID + 1 for a non-empty library", () => {
    const contents = createMockContents(3);
    // Contents have IDs [1, 2, 3]
    const result = calculateNewContentId(contents);
    expect(result).toBe(4);
  });

  it("should handle non-sequential IDs", () => {
    const contents = [
      createMockContent({ id: asContentId(1) }),
      createMockContent({ id: asContentId(5) }),
      createMockContent({ id: asContentId(10) }),
    ];
    const result = calculateNewContentId(contents);
    expect(result).toBe(11);
  });

  it("should handle single content", () => {
    const contents = [createMockContent({ id: asContentId(1) })];
    const result = calculateNewContentId(contents);
    expect(result).toBe(2);
  });

  it("should handle large ID numbers", () => {
    const contents = [createMockContent({ id: asContentId(9999) })];
    const result = calculateNewContentId(contents);
    expect(result).toBe(10000);
  });
});

// ============================================================================
// isContentIdUnique Tests
// ============================================================================

describe("isContentIdUnique", () => {
  it("should return true for unique ID in empty library", () => {
    const result = isContentIdUnique(1, []);
    expect(result).toBe(true);
  });

  it("should return true for ID not in library", () => {
    const contents = createMockContents(3);
    const result = isContentIdUnique(99, contents);
    expect(result).toBe(true);
  });

  it("should return false for existing ID", () => {
    const contents = createMockContents(3);
    const result = isContentIdUnique(2, contents);
    expect(result).toBe(false);
  });

  it("should return false when ID exists at any position", () => {
    const contents = [
      createMockContent({ id: asContentId(5) }),
      createMockContent({ id: asContentId(1) }),
      createMockContent({ id: asContentId(3) }),
    ];
    const result = isContentIdUnique(3, contents);
    expect(result).toBe(false);
  });
});

// ============================================================================
// calculatePosition Tests
// ============================================================================

describe("calculatePosition", () => {
  it("should return 0 for starred content in empty library", () => {
    const starredContent = createMockContent({ is_starred: true });
    const result = calculatePosition(starredContent, []);
    expect(result).toBe(0);
  });

  it("should return 0 for starred content regardless of existing contents", () => {
    const contents = createMockContents(5);
    const starredContent = createMockContent({ is_starred: true });
    const result = calculatePosition(starredContent, contents);
    expect(result).toBe(0);
  });

  it("should return number of starred items for non-starred content", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 1 }),
      createMockContent({ id: asContentId(3), is_starred: false, position: 2 }),
      createMockContent({ id: asContentId(4), is_starred: false, position: 3 }),
    ];
    const nonStarredContent = createMockContent({ is_starred: false });
    const result = calculatePosition(nonStarredContent, contents);
    expect(result).toBe(2); // After 2 starred items
  });

  it("should return 0 for non-starred content when no starred items exist", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: false, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: false, position: 1 }),
    ];
    const nonStarredContent = createMockContent({ is_starred: false });
    const result = calculatePosition(nonStarredContent, contents);
    expect(result).toBe(0);
  });

  it("should handle all-starred library", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 1 }),
      createMockContent({ id: asContentId(3), is_starred: true, position: 2 }),
    ];
    const nonStarredContent = createMockContent({ is_starred: false });
    const result = calculatePosition(nonStarredContent, contents);
    expect(result).toBe(3); // After all 3 starred items
  });
});

// ============================================================================
// shiftPositions Tests
// ============================================================================

describe("shiftPositions", () => {
  it("should shift positions at and after fromPosition", () => {
    const contents = [
      createMockContent({ id: asContentId(1), position: 0 }),
      createMockContent({ id: asContentId(2), position: 1 }),
      createMockContent({ id: asContentId(3), position: 2 }),
      createMockContent({ id: asContentId(4), position: 3 }),
    ];
    const result = shiftPositions(contents, 2);
    expect(result).toEqual([
      expect.objectContaining({ id: asContentId(1), position: 0 }),
      expect.objectContaining({ id: asContentId(2), position: 1 }),
      expect.objectContaining({ id: asContentId(3), position: 3 }), // Shifted
      expect.objectContaining({ id: asContentId(4), position: 4 }), // Shifted
    ]);
  });

  it("should not shift positions before fromPosition", () => {
    const contents = [
      createMockContent({ id: asContentId(1), position: 0 }),
      createMockContent({ id: asContentId(2), position: 1 }),
      createMockContent({ id: asContentId(3), position: 2 }),
    ];
    const result = shiftPositions(contents, 2);
    expect(result[0].position).toBe(0);
    expect(result[1].position).toBe(1);
  });

  it("should handle shifting from position 0", () => {
    const contents = [
      createMockContent({ id: asContentId(1), position: 0 }),
      createMockContent({ id: asContentId(2), position: 1 }),
    ];
    const result = shiftPositions(contents, 0);
    expect(result).toEqual([
      expect.objectContaining({ id: asContentId(1), position: 1 }),
      expect.objectContaining({ id: asContentId(2), position: 2 }),
    ]);
  });

  it("should handle empty array", () => {
    const result = shiftPositions([], 0);
    expect(result).toEqual([]);
  });

  it("should not shift when fromPosition is beyond all positions", () => {
    const contents = [
      createMockContent({ id: asContentId(1), position: 0 }),
      createMockContent({ id: asContentId(2), position: 1 }),
    ];
    const result = shiftPositions(contents, 5);
    expect(result).toEqual([
      expect.objectContaining({ id: asContentId(1), position: 0 }),
      expect.objectContaining({ id: asContentId(2), position: 1 }),
    ]);
  });
});

// ============================================================================
// normalizePositions Tests
// ============================================================================

describe("normalizePositions", () => {
  it("should renumber starred content starting from 0", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 5 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 10 }),
    ];
    const result = normalizePositions(contents);
    expect(result[0].position).toBe(0);
    expect(result[1].position).toBe(1);
  });

  it("should renumber non-starred content after starred section", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 1 }),
      createMockContent({ id: asContentId(3), is_starred: false, position: 10 }),
      createMockContent({ id: asContentId(4), is_starred: false, position: 20 }),
    ];
    const result = normalizePositions(contents);
    expect(result).toEqual([
      expect.objectContaining({ id: asContentId(1), position: 0 }),
      expect.objectContaining({ id: asContentId(2), position: 1 }),
      expect.objectContaining({ id: asContentId(3), position: 2 }), // After starred section
      expect.objectContaining({ id: asContentId(4), position: 3 }),
    ]);
  });

  it("should handle all-starred content", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 1 }),
      createMockContent({ id: asContentId(3), is_starred: true, position: 2 }),
    ];
    const result = normalizePositions(contents);
    expect(result.map((c) => c.position)).toEqual([0, 1, 2]);
  });

  it("should handle all-non-starred content", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: false, position: 5 }),
      createMockContent({ id: asContentId(2), is_starred: false, position: 15 }),
    ];
    const result = normalizePositions(contents);
    expect(result.map((c) => c.position)).toEqual([0, 1]);
  });

  it("should handle mixed positions with gaps", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 5 }), // Gap
      createMockContent({ id: asContentId(3), is_starred: false, position: 10 }), // Gap
      createMockContent({ id: asContentId(4), is_starred: false, position: 25 }), // Gap
    ];
    const result = normalizePositions(contents);
    expect(result.map((c) => c.position)).toEqual([0, 1, 2, 3]);
  });

  it("should use ascending id to break equal position ties", () => {
    const contents = [
      createMockContent({ id: asContentId(3), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(5), is_starred: false, position: 10 }),
      createMockContent({ id: asContentId(4), is_starred: false, position: 10 }),
    ];

    const result = normalizePositions(contents);

    expect(result.map((content) => content.id)).toEqual([2, 3, 4, 5]);
    expect(result.map((content) => content.position)).toEqual([0, 1, 2, 3]);
  });

  it("should handle empty array", () => {
    const result = normalizePositions([]);
    expect(result).toEqual([]);
  });

  it("should preserve content count and IDs", () => {
    const contents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: false, position: 10 }),
      createMockContent({ id: asContentId(3), is_starred: false, position: 20 }),
    ];
    const result = normalizePositions(contents);
    expect(result).toHaveLength(3);
    expect(result.map((c) => c.id)).toEqual([1, 2, 3]);
  });
});

// ============================================================================
// insertContentWithPositionShift Tests
// ============================================================================

describe("insertContentWithPositionShift", () => {
  it("should shift same-library positions at and after insertion position", () => {
    const existing = [
      createMockContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true }),
      createMockContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, is_starred: false }),
      createMockContent({ id: asContentId(3), library_id: asLibraryId(1), position: 2, is_starred: false }),
    ];
    const newContent = createMockContent({
      id: asContentId(99),
      library_id: asLibraryId(1),
      position: 1,
      is_starred: false,
    });

    const result = insertContentWithPositionShift(existing, newContent);
    const byId = new Map(result.map((content) => [content.id, content]));

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(byId.get(asLibraryId(1))?.position).toBe(0);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(byId.get(asLibraryId(2))?.position).toBe(2);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(byId.get(asLibraryId(3))?.position).toBe(3);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(byId.get(asLibraryId(99))?.position).toBe(1);
  });

  it("should not shift contents from other libraries", () => {
    const existing = [
      createMockContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 }),
      createMockContent({ id: asContentId(2), library_id: asLibraryId(2), position: 0 }),
    ];
    const newContent = createMockContent({ id: asContentId(50), library_id: asLibraryId(1), position: 0 });

    const result = insertContentWithPositionShift(existing, newContent);
    const libraryTwoItem = result.find((content) => content.id === asContentId(2));

    expect(libraryTwoItem?.position).toBe(0);
  });

  it("should replace existing same-id item instead of duplicating", () => {
    const existing = [
      createMockContent({ id: asContentId(8), library_id: asLibraryId(1), position: 0 }),
      createMockContent({ id: asContentId(9), library_id: asLibraryId(1), position: 1 }),
    ];
    const replacement = createMockContent({ id: asContentId(8), library_id: asLibraryId(1), position: 1 });

    const result = insertContentWithPositionShift(existing, replacement);
    const idList = result.map((content) => content.id);

    expect(idList.filter((id) => id === 8)).toHaveLength(1);
    expect(result.find((content) => content.id === asContentId(8))?.position).toBe(1);
  });
});

describe("repositionContentsAfterStarToggle", () => {
  it("moves a newly starred item to the top of the starred group", () => {
    const existing = [
      createMockContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true }),
      createMockContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, is_starred: true }),
      createMockContent({ id: asContentId(3), library_id: asLibraryId(1), position: 2, is_starred: false }),
    ];
    const updated = createMockContent({
      id: asContentId(3),
      library_id: asLibraryId(1),
      position: 2,
      is_starred: true,
      updated_at: 99,
    });

    const result = repositionContentsAfterStarToggle(existing, updated)
      .filter((content) => content.library_id === 1)
      .sort((a, b) => a.position - b.position);

    expect(result.map((content) => content.id)).toEqual([3, 1, 2]);
    expect(result.map((content) => content.position)).toEqual([0, 1, 2]);
  });

  it("moves a newly unstarred item to the top of the non-starred group only", () => {
    const existing = [
      createMockContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true }),
      createMockContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, is_starred: true }),
      createMockContent({ id: asContentId(3), library_id: asLibraryId(1), position: 2, is_starred: false }),
      createMockContent({ id: asContentId(9), library_id: asLibraryId(2), position: 0, is_starred: false }),
    ];
    const updated = createMockContent({
      id: asContentId(2),
      library_id: asLibraryId(1),
      position: 1,
      is_starred: false,
      updated_at: 99,
    });

    const result = repositionContentsAfterStarToggle(existing, updated);
    const libraryOneContents = result
      .filter((content) => content.library_id === 1)
      .sort((a, b) => a.position - b.position);

    expect(libraryOneContents.map((content) => content.id)).toEqual([1, 2, 3]);
    expect(libraryOneContents.map((content) => content.position)).toEqual([0, 1, 2]);
    expect(result.find((content) => content.id === asContentId(9))?.position).toBe(0);
  });
});

// ============================================================================
// Integration Scenarios
// ============================================================================

describe("Cross-library move integration scenarios", () => {
  it("should correctly calculate ID and position for moving non-starred to empty library", () => {
    const destinationContents: Content[] = [];
    const contentToMove = createMockContent({ id: asContentId(5), is_starred: false });

    const newId = calculateNewContentId(destinationContents);
    const newPosition = calculatePosition(contentToMove, destinationContents);

    expect(newId).toBe(1);
    expect(newPosition).toBe(0);
  });

  it("should correctly calculate ID and position for moving starred to library with existing content", () => {
    const destinationContents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: false, position: 1 }),
      createMockContent({ id: asContentId(3), is_starred: false, position: 2 }),
    ];
    const starredContentToMove = createMockContent({ id: asContentId(10), is_starred: true });

    const newId = calculateNewContentId(destinationContents);
    const newPosition = calculatePosition(starredContentToMove, destinationContents);

    expect(newId).toBe(4);
    expect(newPosition).toBe(0); // Starred content goes to top
  });

  it("should correctly calculate ID and position for moving non-starred to library with starred content", () => {
    const destinationContents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: true, position: 1 }),
    ];
    const nonStarredContentToMove = createMockContent({ id: asContentId(10), is_starred: false });

    const newId = calculateNewContentId(destinationContents);
    const newPosition = calculatePosition(nonStarredContentToMove, destinationContents);

    expect(newId).toBe(3);
    expect(newPosition).toBe(2); // After 2 starred items
  });

  it("should normalize positions after moving content", () => {
    const libraryContents = [
      createMockContent({ id: asContentId(1), is_starred: true, position: 0 }),
      createMockContent({ id: asContentId(2), is_starred: false, position: 10 }), // Gap
      createMockContent({ id: asContentId(3), is_starred: false, position: 25 }), // Gap
    ];

    const normalized = normalizePositions(libraryContents);

    expect(normalized).toEqual([
      expect.objectContaining({ id: asContentId(1), is_starred: true, position: 0 }),
      expect.objectContaining({ id: asContentId(2), is_starred: false, position: 1 }),
      expect.objectContaining({ id: asContentId(3), is_starred: false, position: 2 }),
    ]);
  });
});
