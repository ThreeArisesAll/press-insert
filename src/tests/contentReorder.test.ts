/**
 * Unit tests for contentReorder utilities
 *
 * Tests cover:
 * - computeSingleItemSwap: Core swap position computation logic
 * - Edge cases: missing source/target, same position, duplicates
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect } from "vitest";
import {
  computeSingleItemSwap,
  sortContentsForDisplay,
  compareContentStarGroup,
  compareContentPosition,
  compareContentType,
  compareContentRapidId,
  compareContentTextValue,
} from "../utils/contentReorder";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";

describe("computeSingleItemSwap", () => {
  it("swaps positions of two content items by ID", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(1, 3, contents);

    expect(result).not.toBeNull();
    expect(result!.updated.map((c) => ({ id: c.id, position: c.position }))).toEqual([
      { id: asContentId(1), position: 2 },
      { id: asContentId(2), position: 1 },
      { id: asContentId(3), position: 0 },
    ]);
    expect(result!.positions).toEqual([
      { id: asContentId(1), position: 2 },
      { id: asContentId(3), position: 0 },
    ]);
  });

  it("returns null when source content is not found", () => {
    const contents = [createContent({ id: asContentId(1), position: 0 })];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(999, 1, contents);

    expect(result).toBeNull();
  });

  it("returns null when target content is not found", () => {
    const contents = [createContent({ id: asContentId(1), position: 0 })];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(1, 999, contents);

    expect(result).toBeNull();
  });

  it("returns null when both source and target are missing", () => {
    const contents: Content[] = [];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).toBeNull();
  });

  it("preserves unchanged items when swapping adjacent items", () => {
    const contents = [createContent({ id: asContentId(1), position: 0 }), createContent({ id: asContentId(2), position: 1 })];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).not.toBeNull();
    expect(result!.updated).toHaveLength(2);
    expect(result!.updated[0]).toMatchObject({ id: asContentId(1), position: 1 });
    expect(result!.updated[1]).toMatchObject({ id: asContentId(2), position: 0 });
  });

  it("does not mutate the original contents array", () => {
    const contents = [createContent({ id: asContentId(1), position: 0 }), createContent({ id: asContentId(2), position: 1 })];
    const originalPositions = contents.map((c) => c.position);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    computeSingleItemSwap(1, 2, contents);

    expect(contents.map((c) => c.position)).toEqual(originalPositions);
  });

  it("swaps correctly when both items have the same position value", () => {
    const contents = [createContent({ id: asContentId(1), position: 5 }), createContent({ id: asContentId(2), position: 5 })];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).not.toBeNull();
    expect(result!.updated.find((c) => c.id === asContentId(1))!.position).toBe(5);
    expect(result!.updated.find((c) => c.id === asContentId(2))!.position).toBe(5);
  });

  it("preserves other fields beyond position during swap", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0, text_value: "Alpha", is_starred: true }),
      createContent({ id: asContentId(2), position: 1, text_value: "Beta", is_starred: false }),
    ];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).not.toBeNull();
    const updated1 = result!.updated.find((c) => c.id === asContentId(1));
    const updated2 = result!.updated.find((c) => c.id === asContentId(2));
    expect(updated1?.text_value).toBe("Alpha");
    expect(updated1?.is_starred).toBe(true);
    expect(updated2?.text_value).toBe("Beta");
    expect(updated2?.is_starred).toBe(false);
  });
});

// ============================================================
// Comparators
// ============================================================

describe("compareContentStarGroup", () => {
  it("places starred before non-starred", () => {
    const a = createContent({ id: asContentId(1), position: 0, is_starred: true });
    const b = createContent({ id: asContentId(2), position: 0, is_starred: false });

    expect(compareContentStarGroup(a, b)).toBe(-1);
    expect(compareContentStarGroup(b, a)).toBe(1);
  });

  it("returns 0 when both are starred", () => {
    const a = createContent({ id: asContentId(1), position: 0, is_starred: true });
    const b = createContent({ id: asContentId(2), position: 0, is_starred: true });

    expect(compareContentStarGroup(a, b)).toBe(0);
  });

  it("returns 0 when both are non-starred", () => {
    const a = createContent({ id: asContentId(1), position: 0, is_starred: false });
    const b = createContent({ id: asContentId(2), position: 0, is_starred: false });

    expect(compareContentStarGroup(a, b)).toBe(0);
  });
});

describe("compareContentPosition", () => {
  it("sorts by position ascending", () => {
    const a = createContent({ id: asContentId(1), position: 3 });
    const b = createContent({ id: asContentId(2), position: 1 });

    expect(compareContentPosition(a, b)).toBeGreaterThan(0);
    expect(compareContentPosition(b, a)).toBeLessThan(0);
  });

  it("falls back to id comparison when positions are equal", () => {
    const a = createContent({ id: asContentId(1), position: 5 });
    const b = createContent({ id: asContentId(2), position: 5 });

    expect(compareContentPosition(a, b)).toBeLessThan(0);
    expect(compareContentPosition(b, a)).toBeGreaterThan(0);
  });

  it("returns 0 when both position and id are equal", () => {
    const a = createContent({ id: asContentId(1), position: 5 });
    const b = createContent({ id: asContentId(1), position: 5 });

    expect(compareContentPosition(a, b)).toBe(0);
  });
});

describe("compareContentType", () => {
  it("orders text before image", () => {
    const text = createContent({ id: asContentId(1), position: 0, content_type: "text" });
    const image = createContent({ id: asContentId(2), position: 0, content_type: "image" });

    expect(compareContentType(text, image)).toBeLessThan(0);
  });

  it("orders image before video", () => {
    const image = createContent({ id: asContentId(1), position: 0, content_type: "image" });
    const video = createContent({ id: asContentId(2), position: 0, content_type: "video" });

    expect(compareContentType(image, video)).toBeLessThan(0);
  });

  it("orders video before audio", () => {
    const video = createContent({ id: asContentId(1), position: 0, content_type: "video" });
    const audio = createContent({ id: asContentId(2), position: 0, content_type: "audio" });

    expect(compareContentType(video, audio)).toBeLessThan(0);
  });

  it("treats unknown content types as lowest priority", () => {
    const text = createContent({ id: asContentId(1), position: 0, content_type: "text" });
    const unknown = createContent({ id: asContentId(2), position: 0, content_type: "url" as Content["content_type"] });

    expect(compareContentType(text, unknown)).toBeLessThan(0);
  });

  it("returns 0 for same content type", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "image" });
    const b = createContent({ id: asContentId(2), position: 0, content_type: "image" });

    expect(compareContentType(a, b)).toBe(0);
  });
});

describe("compareContentRapidId", () => {
  it("sorts by rapid_id ascending", () => {
    const a = createContent({ id: asContentId(1), position: 0, rapid_id: asContentId(10) });
    const b = createContent({ id: asContentId(2), position: 0, rapid_id: asContentId(5) });

    expect(compareContentRapidId(a, b)).toBeGreaterThan(0);
    expect(compareContentRapidId(b, a)).toBeLessThan(0);
  });

  it("treats null rapid_id as Infinity (sorted last)", () => {
    const withRapidId = createContent({ id: asContentId(1), position: 0, rapid_id: asContentId(1) });
    const withoutRapidId = { ...createContent({ id: asContentId(2), position: 0 }), rapid_id: null };

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(compareContentRapidId(withRapidId, withoutRapidId)).toBeLessThan(0);
  });

  it("falls back to id comparison when rapid_ids are equal", () => {
    const a = createContent({ id: asContentId(1), position: 0, rapid_id: asContentId(5) });
    const b = createContent({ id: asContentId(2), position: 0, rapid_id: asContentId(5) });

    expect(compareContentRapidId(a, b)).toBeLessThan(0);
  });

  it("both null rapid_ids fall back to id comparison", () => {
    const a = { ...createContent({ id: asContentId(3), position: 0 }), rapid_id: null };
    const b = { ...createContent({ id: asContentId(1), position: 0 }), rapid_id: null };

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(compareContentRapidId(a, b)).toBeGreaterThan(0);
  });
});

describe("compareContentTextValue", () => {
  it("items with note_text come before those without", () => {
    const withNote = createContent({ id: asContentId(1), position: 0, note_text: "A note" });
    const withoutNote = createContent({ id: asContentId(2), position: 0 });

    expect(compareContentTextValue(withNote, withoutNote)).toBeLessThan(0);
    expect(compareContentTextValue(withoutNote, withNote)).toBeGreaterThan(0);
  });

  it("sorts by note_text alphabetically when both have notes", () => {
    const a = createContent({ id: asContentId(1), position: 0, note_text: "Alpha" });
    const b = createContent({ id: asContentId(2), position: 0, note_text: "Beta" });

    expect(compareContentTextValue(a, b)).toBeLessThan(0);
  });

  it("falls back to position when note_texts are identical", () => {
    const a = createContent({ id: asContentId(1), position: 0, note_text: "Same" });
    const b = createContent({ id: asContentId(2), position: 1, note_text: "Same" });

    expect(compareContentTextValue(a, b)).toBeLessThan(0);
  });

  it("text type comes before non-text when neither has note_text", () => {
    const textItem = createContent({ id: asContentId(1), position: 0, content_type: "text", text_value: "Hello" });
    const imageItem = createContent({ id: asContentId(2), position: 0, content_type: "image" });

    expect(compareContentTextValue(textItem, imageItem)).toBeLessThan(0);
    expect(compareContentTextValue(imageItem, textItem)).toBeGreaterThan(0);
  });

  it("sorts by text_value when both are text type without note_text", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "text", text_value: "Apple" });
    const b = createContent({ id: asContentId(2), position: 0, content_type: "text", text_value: "Banana" });

    expect(compareContentTextValue(a, b)).toBeLessThan(0);
  });

  it("falls back to position for non-text items without note_text", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "image" });
    const b = createContent({ id: asContentId(2), position: 1, content_type: "image" });

    expect(compareContentTextValue(a, b)).toBeLessThan(0);
  });
});

// ============================================================
// sortContentsForDisplay
// ============================================================

describe("sortContentsForDisplay", () => {
  describe("manual mode (default)", () => {
    it("sorts starred items first, then by position", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, is_starred: false }),
        createContent({ id: asContentId(2), position: 1, is_starred: true }),
        createContent({ id: asContentId(3), position: 2, is_starred: false }),
      ];

      const sorted = sortContentsForDisplay(contents, "manual");

      expect(sorted.map((c) => c.id)).toEqual([2, 1, 3]);
    });

    it("defaults to manual mode when no sortMode is given", () => {
      const contents = [createContent({ id: asContentId(1), position: 2 }), createContent({ id: asContentId(2), position: 0 })];

      const sorted = sortContentsForDisplay(contents);

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("uses id as tiebreaker when positions are equal", () => {
      const contents = [
        createContent({ id: asContentId(3), position: 0 }),
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 0 }),
      ];

      const sorted = sortContentsForDisplay(contents, "manual");

      expect(sorted.map((c) => c.id)).toEqual([1, 2, 3]);
    });
  });

  describe("content-type mode", () => {
    it("sorts by content type order within star groups", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "audio" }),
        createContent({ id: asContentId(2), position: 1, content_type: "text" }),
        createContent({ id: asContentId(3), position: 2, content_type: "image" }),
        createContent({ id: asContentId(4), position: 3, content_type: "video" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type");

      expect(sorted.map((c) => c.id)).toEqual([2, 3, 4, 1]);
    });

    it("reverses sort order with desc direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "text" }),
        createContent({ id: asContentId(2), position: 1, content_type: "audio" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type", "desc");

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("starred items still come first regardless of direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "text", is_starred: false }),
        createContent({ id: asContentId(2), position: 1, content_type: "audio", is_starred: true }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type", "desc");

      expect(sorted[0].id).toBe(2);
    });

    it("uses position as tiebreaker within same content type", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 2, content_type: "text" }),
        createContent({ id: asContentId(2), position: 0, content_type: "text" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type");

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });
  });

  describe("rapid-id mode", () => {
    it("sorts by rapid_id ascending", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_id: asContentId(30) }),
        createContent({ id: asContentId(2), position: 1, rapid_id: asContentId(10) }),
        createContent({ id: asContentId(3), position: 2, rapid_id: asContentId(20) }),
      ];

      const sorted = sortContentsForDisplay(contents, "rapid-id");

      expect(sorted.map((c) => c.id)).toEqual([2, 3, 1]);
    });

    it("places items without rapid_id at the end", () => {
      const contents = [
        { ...createContent({ id: asContentId(1), position: 0 }), rapid_id: null },
        createContent({ id: asContentId(2), position: 1, rapid_id: asContentId(5) }),
        createContent({ id: asContentId(3), position: 2, rapid_id: asContentId(1) }),
      ];

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const sorted = sortContentsForDisplay(contents, "rapid-id");

      expect(sorted.map((c) => c.id)).toEqual([3, 2, 1]);
    });

    it("reverses with desc direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_id: asContentId(1) }),
        createContent({ id: asContentId(2), position: 1, rapid_id: asContentId(10) }),
      ];

      const sorted = sortContentsForDisplay(contents, "rapid-id", "desc");

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });
  });

  describe("content mode", () => {
    it("sorts by note_text presence and value", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1, note_text: "Alpha" }),
        createContent({ id: asContentId(3), position: 2, note_text: "Beta" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content");

      expect(sorted.map((c) => c.id)).toEqual([2, 3, 1]);
    });

    it("sorts text items before non-text items without notes", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "image" }),
        createContent({ id: asContentId(2), position: 1, content_type: "text", text_value: "Hello" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content");

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("reverses with desc direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, note_text: "Alpha" }),
        createContent({ id: asContentId(2), position: 1, note_text: "Beta" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content", "desc");

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });
  });

  describe("unknown sort mode", () => {
    it("falls back to position sort", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 2 }),
        createContent({ id: asContentId(2), position: 0 }),
        createContent({ id: asContentId(3), position: 1 }),
      ];

      const sorted = sortContentsForDisplay(contents, "unknown" as any);

      expect(sorted.map((c) => c.id)).toEqual([2, 3, 1]);
    });
  });

  describe("immutability", () => {
    it("does not mutate the original array", () => {
      const contents = [createContent({ id: asContentId(1), position: 2 }), createContent({ id: asContentId(2), position: 0 })];
      const originalOrder = contents.map((c) => c.id);

      sortContentsForDisplay(contents, "manual");

      expect(contents.map((c) => c.id)).toEqual(originalOrder);
    });
  });
});
