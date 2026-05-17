import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import {
  resolveSameLibraryReorder,
  resolveSameLibraryReorderSelection,
  sortContentsForDisplay,
} from "../utils/contentReorder";

function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: 1,
    library_id: 1,
    content_type: "text",
    text_value: "Test content",
    image_path: null,
    video_path: null,
    audio_path: null,
    note_text: null,
    tags: [],
    position: 0,
    is_starred: false,
    created_at: Date.now(),
    updated_at: Date.now(),
    ...overrides,
  };
}

describe("contentReorder block selection helpers", () => {
  it("sorts by star group, position, then id in manual mode", () => {
    const contents = [
      createMockContent({ id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, position: 1, is_starred: true }),
      createMockContent({ id: 3, position: 2, is_starred: true }),
      createMockContent({ id: 4, position: 3, is_starred: false }),
    ];

    const sorted = sortContentsForDisplay(contents);
    expect(sorted.map((content) => content.id)).toEqual([1, 2, 3, 4]);
    expect(sorted).not.toBe(contents);
  });

  it("manual mode reorders starred items before non-starred items", () => {
    const contents = [
      createMockContent({ id: 4, position: 0, is_starred: false }),
      createMockContent({ id: 3, position: 1, is_starred: true }),
      createMockContent({ id: 2, position: 0, is_starred: true }),
      createMockContent({ id: 1, position: 0, is_starred: true }),
    ];

    const sorted = sortContentsForDisplay(contents);
    expect(sorted.map((content) => content.id)).toEqual([1, 2, 3, 4]);
  });
  it("uses visual list order for same-library block reorder selection", () => {
    const libraryContents = [
      createMockContent({ id: 1, position: 0 }),
      createMockContent({ id: 2, position: 1 }),
      createMockContent({ id: 3, position: 2 }),
      createMockContent({ id: 4, position: 3 }),
    ];

    const selection = resolveSameLibraryReorderSelection(libraryContents, 3, [3, 1]);

    expect(selection).toEqual({
      draggedContentIds: [1, 3],
      isMultiDragBlock: true,
    });
  });

  it("falls back to single-item reorder when the ordered selection spans star groups", () => {
    const libraryContents = [
      createMockContent({ id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, position: 1, is_starred: false }),
      createMockContent({ id: 3, position: 2, is_starred: false }),
    ];

    const selection = resolveSameLibraryReorderSelection(libraryContents, 3, [1, 3]);

    expect(selection).toEqual({
      draggedContentIds: [3],
      isMultiDragBlock: false,
    });
  });

  it("reorders a multi-selection block while preserving visual order", () => {
    const libraryContents = [
      createMockContent({ id: 1, position: 0 }),
      createMockContent({ id: 2, position: 1 }),
      createMockContent({ id: 3, position: 2 }),
      createMockContent({ id: 4, position: 3 }),
      createMockContent({ id: 5, position: 4 }),
    ];

    const reorder = resolveSameLibraryReorder(libraryContents, 3, [3, 1], 5);

    expect(reorder?.draggedContentIds).toEqual([1, 3]);
    expect(reorder?.updatedContents.map((content) => content.id)).toEqual([2, 4, 5, 1, 3]);
    expect(reorder?.blocked).toBe(false);
  });

  describe("sort modes", () => {
    it("manual mode sorts by star group then position (no change when already ordered)", () => {
      const contents = [
        createMockContent({ id: 1, position: 0 }),
        createMockContent({ id: 2, position: 1 }),
        createMockContent({ id: 3, position: 2 }),
      ];
      const sorted = sortContentsForDisplay(contents, "manual");
      expect(sorted.map((c) => c.id)).toEqual([1, 2, 3]);
      expect(sorted).not.toBe(contents);
    });
    it("content-type mode groups by type within star group", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, content_type: "image", position: 0 }),
          createMockContent({ id: 2, content_type: "text", position: 1 }),
          createMockContent({ id: 3, content_type: "audio", position: 2 }),
          createMockContent({ id: 4, content_type: "video", position: 3 }),
        ],
        "content-type",
      );
      // text → image → video → audio
      expect(sorted.map((content) => content.content_type)).toEqual([
        "text",
        "image",
        "video",
        "audio",
      ]);
    });

    it("rapid-id mode sorts by rapid_id ascending", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, rapid_id: 5 }),
          createMockContent({ id: 2, rapid_id: 1 }),
          createMockContent({ id: 3, rapid_id: 10 }),
          createMockContent({ id: 4, rapid_id: 3 }),
        ],
        "rapid-id",
      );
      expect(sorted.map((content) => content.rapid_id)).toEqual([1, 3, 5, 10]);
    });

    it("rapid-id mode puts null rapid_ids at the end sorted by id", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 10, rapid_id: 5 }),
          createMockContent({ id: 20, rapid_id: undefined }),
          createMockContent({ id: 30, rapid_id: 1 }),
          createMockContent({ id: 40, rapid_id: undefined }),
        ],
        "rapid-id",
      );
      expect(sorted.map((content) => content.id)).toEqual([30, 10, 20, 40]);
    });

    it("content mode sorts numbers naturally (第2条 before 第10条)", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, text_value: "第10条" }),
          createMockContent({ id: 2, text_value: "第2条" }),
          createMockContent({ id: 3, text_value: "第1条" }),
        ],
        "content",
      );
      expect(sorted.map((c) => c.text_value)).toEqual(["第1条", "第2条", "第10条"]);
    });

    it("content mode ignores punctuation for sort order", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, text_value: "hello!" }),
          createMockContent({ id: 2, text_value: "hello" }),
          createMockContent({ id: 3, text_value: "hello?" }),
        ],
        "content",
      );
      // punctuation is ignored, so all three compare equal and fall back to position
      expect(sorted.map((c) => c.id)).toEqual([1, 2, 3]);
    });

    it("content mode sorts numbers naturally within same prefix", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, text_value: "img10.png" }),
          createMockContent({ id: 2, text_value: "img1.png" }),
          createMockContent({ id: 3, text_value: "img2.png" }),
        ],
        "content",
      );
      expect(sorted.map((c) => c.text_value)).toEqual(["img1.png", "img2.png", "img10.png"]);
    });

    it("content mode sorts Chinese numbers naturally", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, text_value: "第10章" }),
          createMockContent({ id: 2, text_value: "第2章" }),
          createMockContent({ id: 3, text_value: "第1章" }),
        ],
        "content",
      );
      expect(sorted.map((c) => c.text_value)).toEqual(["第1章", "第2章", "第10章"]);
    });
    it("content mode sorts by text_value alphabetically", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, text_value: "Banana" }),
          createMockContent({ id: 2, text_value: "Apple" }),
          createMockContent({ id: 3, text_value: "Cherry" }),
        ],
        "content",
      );
      expect(sorted.map((content) => content.text_value)).toEqual(["Apple", "Banana", "Cherry"]);
    });

    it("content mode puts items with note_text first, then text type, then non-text", () => {
      const sorted = sortContentsForDisplay(
        [
          createMockContent({ id: 1, text_value: null, note_text: "Zebra" }),
          createMockContent({ id: 2, text_value: "Alpha" }),
          createMockContent({ id: 3, text_value: null, note_text: "Bravo" }),
          createMockContent({ id: 4, content_type: "image", text_value: null }),
        ],
        "content",
      );
      // Tier 1 (has note_text): 3(Bravo), 1(Zebra)
      // Tier 2 (text type, no note): 2(Alpha)
      // Tier 3 (non-text, no note): 4
      expect(sorted.map((content) => content.id)).toEqual([3, 1, 2, 4]);
    });

    it("all modes keep starred items before non-starred", () => {
      const contents = [
        createMockContent({ id: 1, content_type: "image", is_starred: false }),
        createMockContent({ id: 2, content_type: "image", is_starred: true }),
        createMockContent({ id: 3, content_type: "text", is_starred: true }),
        createMockContent({ id: 4, content_type: "audio", is_starred: true }),
        createMockContent({ id: 5, content_type: "text", is_starred: false }),
      ];
      const sorted = sortContentsForDisplay(contents, "content-type");
      const starredIndices = sorted.map((c) => c.is_starred);
      expect(starredIndices).toEqual([true, true, true, false, false]);
    });

    it("supports descending sort direction for content-type mode", () => {
      const contents = [
        createMockContent({ id: 1, content_type: "text", position: 0 }),
        createMockContent({ id: 2, content_type: "image", position: 1 }),
        createMockContent({ id: 3, content_type: "video", position: 2 }),
        createMockContent({ id: 4, content_type: "audio", position: 3 }),
      ];
      const sorted = sortContentsForDisplay(contents, "content-type", "desc");
      expect(sorted.map((c) => c.content_type)).toEqual(["audio", "video", "image", "text"]);
    });

    it("supports descending sort direction for rapid-id mode", () => {
      const contents = [
        createMockContent({ id: 1, rapid_id: 1 }),
        createMockContent({ id: 2, rapid_id: 3 }),
        createMockContent({ id: 3, rapid_id: 5 }),
      ];
      const sorted = sortContentsForDisplay(contents, "rapid-id", "desc");
      expect(sorted.map((c) => c.rapid_id)).toEqual([5, 3, 1]);
    });

    it("supports descending sort direction for content mode", () => {
      const contents = [
        createMockContent({ id: 1, text_value: "Apple" }),
        createMockContent({ id: 2, text_value: "Banana" }),
        createMockContent({ id: 3, text_value: "Cherry" }),
      ];
      const sorted = sortContentsForDisplay(contents, "content", "desc");
      expect(sorted.map((c) => c.text_value)).toEqual(["Cherry", "Banana", "Apple"]);
    });

    it("manual mode ignores sort direction", () => {
      const contents = [
        createMockContent({ id: 1, position: 0 }),
        createMockContent({ id: 2, position: 1 }),
        createMockContent({ id: 3, position: 2 }),
      ];
      const sortedAsc = sortContentsForDisplay(contents, "manual", "asc");
      const sortedDesc = sortContentsForDisplay(contents, "manual", "desc");
      expect(sortedAsc.map((c) => c.id)).toEqual([1, 2, 3]);
      expect(sortedDesc.map((c) => c.id)).toEqual([1, 2, 3]);
    });
  });

  it("clamps block reorder to the current star group boundary", () => {
    const libraryContents = [
      createMockContent({ id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, position: 1, is_starred: true }),
      createMockContent({ id: 3, position: 2, is_starred: false }),
      createMockContent({ id: 4, position: 3, is_starred: false }),
    ];

    const reorder = resolveSameLibraryReorder(libraryContents, 2, [2, 1], 4);

    expect(reorder?.projectedInsertionIndex).toBe(2);
    expect(reorder?.blocked).toBe(true);
    expect(reorder?.updatedContents.map((content) => content.id)).toEqual([1, 2, 3, 4]);
  });
});
