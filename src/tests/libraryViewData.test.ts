/**
 * Tests for buildAppLibraryViewData — the function that derives currentContents
 * and related metadata from raw library/content state.
 *
 * These verify resilience in the move-content flow where a library may become
 * empty or selectedContentId may reference a moved item.
 */
import { describe, it, expect } from "vitest";
import { buildAppLibraryViewData } from "../store/libraryViewData";
import type { Library, Content } from "../types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: 1,
    name: "Test Library",
    library_type: "custom",
    position: 0,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

function makeContent(overrides: Partial<Content> = {}): Content {
  return {
    id: 1,
    library_id: 1,
    content_type: "text",
    text_value: "test",
    image_path: null,
    is_starred: false,
    position: 0,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("buildAppLibraryViewData", () => {
  it("returns currentContents matching selectedLibraryId", () => {
    const libraries = [makeLibrary({ id: 1 }), makeLibrary({ id: 2 })];
    const contents = [
      makeContent({ id: 1, library_id: 1 }),
      makeContent({ id: 2, library_id: 2 }),
      makeContent({ id: 3, library_id: 1 }),
    ];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(2);
    expect(result.currentContents.map((c) => c.id)).toEqual([1, 3]);
    expect(result.contentCountByLibrary.get(1)).toBe(2);
    expect(result.contentCountByLibrary.get(2)).toBe(1);
  });

  it("returns empty currentContents when library has no content (after move)", () => {
    const libraries = [makeLibrary({ id: 1 }), makeLibrary({ id: 2 })];
    // All content moved away from library 1
    const contents = [makeContent({ id: 2, library_id: 2 })];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(0);
    // Library 1 has no content entries → not in the map
    expect(result.contentCountByLibrary.has(1)).toBe(false);
  });

  it("returns empty currentContents when all content is moved away", () => {
    const libraries = [makeLibrary({ id: 1 })];
    const contents: Content[] = [];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(0);
    // No content at all → no library entries in the map
    expect(result.contentCountByLibrary.has(1)).toBe(false);
  });

  it("handles null selectedLibraryId gracefully", () => {
    const libraries = [makeLibrary({ id: 1 })];
    const contents = [makeContent({ id: 1, library_id: 1 })];

    const result = buildAppLibraryViewData(libraries, contents, null);

    expect(result.currentContents).toHaveLength(0);
  });

  it("handles selectedLibraryId pointing to a non-existent library", () => {
    const libraries = [makeLibrary({ id: 1 })];
    const contents = [makeContent({ id: 1, library_id: 1 })];

    const result = buildAppLibraryViewData(libraries, contents, 999);

    expect(result.currentContents).toHaveLength(0);
  });

  it("counts content correctly even when library has no items", () => {
    const libraries = [makeLibrary({ id: 1 }), makeLibrary({ id: 2 })];
    const contents = [makeContent({ id: 1, library_id: 2 })];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(0);
    // Library with no content → not in the map (libraryListData uses ?? 0)
    expect(result.contentCountByLibrary.has(1)).toBe(false);
    expect(result.contentCountByLibrary.get(2)).toBe(1);
    // libraryListData should show correct counts (uses ?? 0)
    const lib1Data = result.libraryListData.find((l) => l.id === "1");
    expect(lib1Data?.contentCount).toBe(0);
    const lib2Data = result.libraryListData.find((l) => l.id === "2");
    expect(lib2Data?.contentCount).toBe(1);
  });

  it("computes customLibraryCount correctly", () => {
    const libraries = [
      makeLibrary({ id: 1, library_type: "clipboard" }),
      makeLibrary({ id: 2, library_type: "custom" }),
      makeLibrary({ id: 3, library_type: "custom" }),
    ];
    const contents: Content[] = [];

    const result = buildAppLibraryViewData(libraries, contents, null);

    expect(result.customLibraryCount).toBe(2);
  });

  it("handles duplicate library_ids in contents resiliently", () => {
    const libraries = [makeLibrary({ id: 1 })];
    // Simulate a state where content was moved and re-inserted with a new ID
    // but the old content wasn't fully cleaned up (edge case during move)
    const contents = [
      makeContent({ id: 1, library_id: 1 }),
      makeContent({ id: 101, library_id: 1 }), // new ID after move-back
    ];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(2);
    expect(result.contentCountByLibrary.get(1)).toBe(2);
  });

  // --------------------------------------------------------------------------
  // Post-move state edge cases
  // --------------------------------------------------------------------------

  it("excludes moved content from currentContents when it belongs to a different library", () => {
    const libraries = [makeLibrary({ id: 1 }), makeLibrary({ id: 2 })];
    // Content was moved from library 1 to library 2
    const contents = [makeContent({ id: 101, library_id: 2, text_value: "moved content" })];

    // Viewing library 1 — moved content should NOT appear
    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(0);
    // Content is correctly counted in library 2
    expect(result.contentCountByLibrary.get(1)).toBeUndefined();
    expect(result.contentCountByLibrary.get(2)).toBe(1);
  });

  it("handles content with negative and zero IDs", () => {
    const libraries = [makeLibrary({ id: 1 })];
    // Edge case: content with unusual IDs (e.g., temporary/optimistic IDs)
    const contents = [
      makeContent({ id: 0, library_id: 1, text_value: "zero id" }),
      makeContent({ id: -1, library_id: 1, text_value: "negative id" }),
    ];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(2);
    expect(result.currentContents[0].id).toBe(0);
    expect(result.currentContents[1].id).toBe(-1);
    expect(result.contentCountByLibrary.get(1)).toBe(2);
  });

  it("handles content with null text_value", () => {
    const libraries = [makeLibrary({ id: 1 })];
    const contents = [makeContent({ id: 1, library_id: 1, text_value: null as unknown as string })];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(1);
    expect(result.currentContents[0].text_value).toBeNull();
  });

  it("treats unmatched library IDs in content as separate counts", () => {
    // Content references a library_id that doesn't exist in libraries array
    const libraries = [makeLibrary({ id: 1 })];
    const contents = [
      makeContent({ id: 1, library_id: 1 }),
      makeContent({ id: 2, library_id: 999 }), // Orphaned content
    ];

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(1);
    // Orphaned content is counted but doesn't appear in currentContents for library 1
    expect(result.contentCountByLibrary.has(999)).toBe(true);
    expect(result.contentCountByLibrary.get(999)).toBe(1);
    // LibraryListData for library 1 shows only its content
    const lib1Data = result.libraryListData.find((l) => l.id === "1");
    expect(lib1Data?.contentCount).toBe(1);
  });

  it("handles large content counts correctly", () => {
    const libraries = [makeLibrary({ id: 1 })];
    // Generate 1000 content items
    const contents = Array.from({ length: 1000 }, (_, i) =>
      makeContent({ id: i + 1, library_id: 1, text_value: `content-${i}` }),
    );

    const result = buildAppLibraryViewData(libraries, contents, 1);

    expect(result.currentContents).toHaveLength(1000);
    expect(result.contentCountByLibrary.get(1)).toBe(1000);
    const lib1Data = result.libraryListData.find((l) => l.id === "1");
    expect(lib1Data?.contentCount).toBe(1000);
  });
});
