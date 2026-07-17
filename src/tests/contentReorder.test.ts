/**
 * Unit tests for contentReorder utilities
 *
 * Tests cover:
 * - computeSingleItemSwap: Core swap position computation logic
 * - Edge cases: missing source/target, same position, duplicates
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach } from "vitest";
import {
  computeSingleItemSwap,
  sortContentsForDisplay,
  compareContentStarGroup,
  compareContentPosition,
  compareContentType,
  compareContentFileExtension,
  compareContentRapidId,
  compareContentNote,
  compareContentRapidAlias,
  resolveSwapSourceStarred,
} from "../utils/contentReorder";
import { createContent } from "./helpers/contentFactory";
import { initVideoExtensions } from "../utils/videoCompatibility";
import type { Content, ContentId } from "../types";

beforeEach(() => {
  initVideoExtensions({
    canonical: ["mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv"],
    playable: ["mp4", "mov", "m4v"],
  });
});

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
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
    ];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).not.toBeNull();
    expect(result!.updated).toHaveLength(2);
    expect(result!.updated[0]).toMatchObject({ id: asContentId(1), position: 1 });
    expect(result!.updated[1]).toMatchObject({ id: asContentId(2), position: 0 });
  });

  it("does not mutate the original contents array", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
    ];
    const originalPositions = contents.map((c) => c.position);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    computeSingleItemSwap(1, 2, contents);

    expect(contents.map((c) => c.position)).toEqual(originalPositions);
  });

  it("swaps correctly when both items have the same position value", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 5 }),
      createContent({ id: asContentId(2), position: 5 }),
    ];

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
// resolveSwapSourceStarred
// ============================================================

describe("resolveSwapSourceStarred", () => {
  it("returns null for empty swap source", () => {
    const contentById = new Map([[asContentId(1), createContent({ id: asContentId(1), is_starred: true })]]);
    expect(resolveSwapSourceStarred([], contentById)).toBeNull();
  });

  it("returns true for a single starred item", () => {
    const contentById = new Map([[asContentId(1), createContent({ id: asContentId(1), is_starred: true })]]);
    expect(resolveSwapSourceStarred([asContentId(1)], contentById)).toBe(true);
  });

  it("returns false for a single non-starred item", () => {
    const contentById = new Map([[asContentId(1), createContent({ id: asContentId(1), is_starred: false })]]);
    expect(resolveSwapSourceStarred([asContentId(1)], contentById)).toBe(false);
  });

  it("returns true when all multi-item sources are starred", () => {
    const contentById = new Map([
      [asContentId(1), createContent({ id: asContentId(1), is_starred: true })],
      [asContentId(2), createContent({ id: asContentId(2), is_starred: true })],
      [asContentId(3), createContent({ id: asContentId(3), is_starred: true })],
    ]);
    expect(resolveSwapSourceStarred([asContentId(1), asContentId(2), asContentId(3)], contentById)).toBe(true);
  });

  it("returns false when all multi-item sources are non-starred", () => {
    const contentById = new Map([
      [asContentId(1), createContent({ id: asContentId(1), is_starred: false })],
      [asContentId(2), createContent({ id: asContentId(2), is_starred: false })],
    ]);
    expect(resolveSwapSourceStarred([asContentId(1), asContentId(2)], contentById)).toBe(false);
  });

  it("returns null when multi-item sources have mixed star status", () => {
    const contentById = new Map([
      [asContentId(1), createContent({ id: asContentId(1), is_starred: true })],
      [asContentId(2), createContent({ id: asContentId(2), is_starred: false })],
    ]);
    expect(resolveSwapSourceStarred([asContentId(1), asContentId(2)], contentById)).toBeNull();
  });

  it("ignores not-found source items and considers only found ones", () => {
    const contentById = new Map([[asContentId(1), createContent({ id: asContentId(1), is_starred: true })]]);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveSwapSourceStarred([1, 999], contentById)).toBe(true);
  });

  it("returns null when all source items are not found", () => {
    const contentById = new Map<ContentId, Content>();
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveSwapSourceStarred([999, 998], contentById)).toBeNull();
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
  it("orders text before file", () => {
    const text = createContent({ id: asContentId(1), position: 0, content_type: "text" });
    const file = createContent({ id: asContentId(2), position: 0, content_type: "file" });

    expect(compareContentType(text, file)).toBeLessThan(0);
  });

  it("orders url before file", () => {
    const url = createContent({ id: asContentId(1), position: 0, content_type: "url" });
    const file = createContent({ id: asContentId(2), position: 0, content_type: "file" });

    expect(compareContentType(url, file)).toBeLessThan(0);
  });

  it("treats unknown content types as lowest priority", () => {
    const text = createContent({ id: asContentId(1), position: 0, content_type: "text" });
    const unknown = createContent({ id: asContentId(2), position: 0, content_type: "url" as Content["content_type"] });

    expect(compareContentType(text, unknown)).toBeLessThan(0);
  });

  it("returns 0 for same content type", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "file" });
    const b = createContent({ id: asContentId(2), position: 0, content_type: "file" });

    expect(compareContentType(a, b)).toBe(0);
  });

  it("orders image before video within file type", () => {
    const image = createContent({ id: asContentId(1), position: 0, content_type: "file", file_path: "photo.png" });
    const video = createContent({ id: asContentId(2), position: 0, content_type: "file", file_path: "clip.mp4" });

    expect(compareContentType(image, video)).toBeLessThan(0);
  });

  it("orders video before audio within file type", () => {
    const video = createContent({ id: asContentId(1), position: 0, content_type: "file", file_path: "clip.mp4" });
    const audio = createContent({ id: asContentId(2), position: 0, content_type: "file", file_path: "track.mp3" });

    expect(compareContentType(video, audio)).toBeLessThan(0);
  });

  it("orders audio before generic file", () => {
    const audio = createContent({ id: asContentId(1), position: 0, content_type: "file", file_path: "track.mp3" });
    const generic = createContent({ id: asContentId(2), position: 0, content_type: "file", file_path: "doc.pdf" });

    expect(compareContentType(audio, generic)).toBeLessThan(0);
  });

  it("orders text before image file", () => {
    const text = createContent({ id: asContentId(1), position: 0, content_type: "text" });
    const image = createContent({ id: asContentId(2), position: 0, content_type: "file", file_path: "photo.png" });

    expect(compareContentType(text, image)).toBeLessThan(0);
  });
});

describe("compareContentFileExtension", () => {
  it("sorts by extension alphabetically", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "file", file_path: "photo.jpg" });
    const b = createContent({ id: asContentId(2), position: 0, content_type: "file", file_path: "clip.avi" });

    expect(compareContentFileExtension(a, b)).toBeGreaterThan(0);
    expect(compareContentFileExtension(b, a)).toBeLessThan(0);
  });

  it("returns 0 for same extension", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "file", file_path: "a.png" });
    const b = createContent({ id: asContentId(2), position: 0, content_type: "file", file_path: "b.png" });

    expect(compareContentFileExtension(a, b)).toBe(0);
  });

  it("returns 0 when both have no extension (text/url)", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "text" });
    const b = createContent({ id: asContentId(2), position: 0, content_type: "url" });

    expect(compareContentFileExtension(a, b)).toBe(0);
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
});

describe("compareContentNote", () => {
  it("sorts by note_text alphabetically when both have notes", () => {
    const a = createContent({ id: asContentId(1), position: 0, note_text: "Alpha" });
    const b = createContent({ id: asContentId(2), position: 0, note_text: "Beta" });

    expect(compareContentNote(a, b)).toBeLessThan(0);
  });

  it("items with notes come before those without", () => {
    const withNote = createContent({ id: asContentId(1), position: 0, note_text: "Zebra" });
    const withoutNote = createContent({ id: asContentId(2), position: 0, content_type: "text", text_value: "Apple" });

    expect(compareContentNote(withNote, withoutNote)).toBeLessThan(0);
    expect(compareContentNote(withoutNote, withNote)).toBeGreaterThan(0);
  });

  it("sorts by rapid_id when both have notes with identical text", () => {
    const a = createContent({ id: asContentId(1), position: 0, note_text: "Same", rapid_id: asContentId(30) });
    const b = createContent({ id: asContentId(2), position: 0, note_text: "Same", rapid_id: asContentId(10) });

    // same note → rapid_id ascending: 10 < 30
    expect(compareContentNote(a, b)).toBeGreaterThan(0);
    expect(compareContentNote(b, a)).toBeLessThan(0);
  });

  it("sorts by rapid_id when neither has a note", () => {
    const a = createContent({ id: asContentId(1), position: 0, content_type: "file", rapid_id: asContentId(30) });
    const b = createContent({
      id: asContentId(2),
      position: 0,
      content_type: "text",
      text_value: "Apple",
      rapid_id: asContentId(10),
    });

    // both no note → rapid_id ascending: 10 < 30
    expect(compareContentNote(a, b)).toBeGreaterThan(0);
    expect(compareContentNote(b, a)).toBeLessThan(0);
  });

  it("text_value is not used as a sort key", () => {
    // Both text type without note → no-note group, sorted by rapid_id (not text_value)
    const a = createContent({
      id: asContentId(1),
      position: 0,
      content_type: "text",
      text_value: "Apple",
      rapid_id: asContentId(30),
    });
    const b = createContent({
      id: asContentId(2),
      position: 0,
      content_type: "text",
      text_value: "Banana",
      rapid_id: asContentId(10),
    });

    // rapid_id 10 < 30, regardless of text_value "Apple" < "Banana"
    expect(compareContentNote(a, b)).toBeGreaterThan(0);
  });
});

describe("compareContentRapidAlias", () => {
  it("sorts by rapid_alias alphabetically when both have aliases", () => {
    const a = createContent({ id: asContentId(1), position: 0, rapid_alias: "alpha" });
    const b = createContent({ id: asContentId(2), position: 0, rapid_alias: "beta" });

    expect(compareContentRapidAlias(a, b)).toBeLessThan(0);
  });

  it("items with aliases come before those without", () => {
    const withAlias = createContent({ id: asContentId(1), position: 0, rapid_alias: "zebra" });
    const withoutAlias = createContent({ id: asContentId(2), position: 0, rapid_alias: null });

    expect(compareContentRapidAlias(withAlias, withoutAlias)).toBeLessThan(0);
    expect(compareContentRapidAlias(withoutAlias, withAlias)).toBeGreaterThan(0);
  });

  it("sorts by rapid_id when both have aliases with identical text", () => {
    const a = createContent({ id: asContentId(1), position: 0, rapid_alias: "same", rapid_id: asContentId(30) });
    const b = createContent({ id: asContentId(2), position: 0, rapid_alias: "same", rapid_id: asContentId(10) });

    // same alias → rapid_id ascending: 10 < 30
    expect(compareContentRapidAlias(a, b)).toBeGreaterThan(0);
    expect(compareContentRapidAlias(b, a)).toBeLessThan(0);
  });

  it("sorts by rapid_id when neither has an alias", () => {
    const a = createContent({ id: asContentId(1), position: 0, rapid_alias: null, rapid_id: asContentId(30) });
    const b = createContent({ id: asContentId(2), position: 0, rapid_alias: null, rapid_id: asContentId(10) });

    // both no alias → rapid_id ascending: 10 < 30
    expect(compareContentRapidAlias(a, b)).toBeGreaterThan(0);
    expect(compareContentRapidAlias(b, a)).toBeLessThan(0);
  });

  it("note_text is not used as a sort key", () => {
    // Both have note_text but no rapid_alias → no-alias group, sorted by rapid_id
    const a = createContent({
      id: asContentId(1),
      position: 0,
      note_text: "Apple",
      rapid_alias: null,
      rapid_id: asContentId(30),
    });
    const b = createContent({
      id: asContentId(2),
      position: 0,
      note_text: "Banana",
      rapid_alias: null,
      rapid_id: asContentId(10),
    });

    // rapid_id 10 < 30, regardless of note_text "Apple" < "Banana"
    expect(compareContentRapidAlias(a, b)).toBeGreaterThan(0);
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
      const contents = [
        createContent({ id: asContentId(1), position: 2 }),
        createContent({ id: asContentId(2), position: 0 }),
      ];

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
        createContent({ id: asContentId(1), position: 0, content_type: "file" }),
        createContent({ id: asContentId(2), position: 1, content_type: "text" }),
        createContent({ id: asContentId(3), position: 2, content_type: "url" }),
        createContent({ id: asContentId(4), position: 3, content_type: "file" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type");

      // text(0) < url(1) < file-generic(5) by priority, rapid_id within same type+ext
      expect(sorted.map((c) => c.id)).toEqual([2, 3, 1, 4]);
    });

    it("reverses sort order with desc direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "text" }),
        createContent({ id: asContentId(2), position: 1, content_type: "file" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type", "desc");

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("starred items still come first regardless of direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "text", is_starred: false }),
        createContent({ id: asContentId(2), position: 1, content_type: "file", is_starred: true }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type", "desc");

      expect(sorted[0].id).toBe(2);
    });

    it("uses rapid_id as tiebreaker within same content type", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "text", rapid_id: asContentId(20) }),
        createContent({ id: asContentId(2), position: 1, content_type: "text", rapid_id: asContentId(10) }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type");

      // same content type → tiebreak by rapid_id ascending: 10 < 20
      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("places items without rapid_id at the end within same content type", () => {
      const contents = [
        { ...createContent({ id: asContentId(1), position: 0, content_type: "text" }), rapid_id: null },
        createContent({ id: asContentId(2), position: 1, content_type: "text", rapid_id: asContentId(5) }),
      ];

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const sorted = sortContentsForDisplay(contents, "content-type");

      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("sorts file items by media category: image → video → audio → generic", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, content_type: "file", file_path: "doc.pdf" }),
        createContent({ id: asContentId(2), position: 1, content_type: "file", file_path: "track.mp3" }),
        createContent({ id: asContentId(3), position: 2, content_type: "file", file_path: "clip.mp4" }),
        createContent({ id: asContentId(4), position: 3, content_type: "file", file_path: "photo.png" }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type");

      // image(2) < video(3) < audio(4) < generic(5)
      expect(sorted.map((c) => c.id)).toEqual([4, 3, 2, 1]);
    });

    it("groups same extension together sorted alphabetically within same media category", () => {
      const contents = [
        createContent({
          id: asContentId(1),
          position: 0,
          content_type: "file",
          file_path: "b.png",
          rapid_id: asContentId(1),
        }),
        createContent({
          id: asContentId(2),
          position: 1,
          content_type: "file",
          file_path: "a.jpg",
          rapid_id: asContentId(2),
        }),
        createContent({
          id: asContentId(3),
          position: 2,
          content_type: "file",
          file_path: "c.png",
          rapid_id: asContentId(3),
        }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type");

      // all image category; ext: jpg < png; within png: rapid_id 1 < 3
      expect(sorted.map((c) => c.id)).toEqual([2, 1, 3]);
    });

    it("uses rapid_id as final tiebreaker within same extension", () => {
      const contents = [
        createContent({
          id: asContentId(1),
          position: 0,
          content_type: "file",
          file_path: "a.png",
          rapid_id: asContentId(30),
        }),
        createContent({
          id: asContentId(2),
          position: 1,
          content_type: "file",
          file_path: "b.png",
          rapid_id: asContentId(10),
        }),
      ];

      const sorted = sortContentsForDisplay(contents, "content-type");

      // same category (image), same ext (png) → rapid_id: 10 < 30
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

  describe("note mode", () => {
    it("sorts by note_text alphabetically; items without notes after by rapid_id (asc)", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_id: asContentId(50) }),
        createContent({ id: asContentId(2), position: 1, note_text: "Beta", rapid_id: asContentId(20) }),
        createContent({ id: asContentId(3), position: 2, note_text: "Alpha", rapid_id: asContentId(30) }),
      ];

      const sorted = sortContentsForDisplay(contents, "note");

      // asc: has-note first (Alpha < Beta), then no-note by rapid_id (50)
      expect(sorted.map((c) => c.id)).toEqual([3, 2, 1]);
    });

    it("desc: items without notes come first by rapid_id desc, then notes alphabetically desc", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_id: asContentId(50) }),
        createContent({ id: asContentId(2), position: 1, note_text: "Alpha", rapid_id: asContentId(20) }),
        createContent({ id: asContentId(3), position: 2, note_text: "Beta", rapid_id: asContentId(30) }),
      ];

      const sorted = sortContentsForDisplay(contents, "note", "desc");

      // desc: no-note first (rapid_id 50 desc), then notes desc (Beta > Alpha)
      expect(sorted.map((c) => c.id)).toEqual([1, 3, 2]);
    });

    it("uses rapid_id as tiebreak within same note", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, note_text: "Same", rapid_id: asContentId(30) }),
        createContent({ id: asContentId(2), position: 1, note_text: "Same", rapid_id: asContentId(10) }),
      ];

      const sorted = sortContentsForDisplay(contents, "note");

      // same note → rapid_id ascending: 10 < 30
      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("starred items always come first regardless of direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, note_text: "Zebra", is_starred: false }),
        createContent({ id: asContentId(2), position: 1, note_text: "Alpha", is_starred: true }),
      ];

      const sorted = sortContentsForDisplay(contents, "note", "desc");

      // starred first even in desc
      expect(sorted[0].id).toBe(2);
    });
  });

  describe("rapid-alias mode", () => {
    it("sorts by rapid_alias alphabetically; items without aliases after by rapid_id (asc)", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_alias: null, rapid_id: asContentId(50) }),
        createContent({ id: asContentId(2), position: 1, rapid_alias: "beta", rapid_id: asContentId(20) }),
        createContent({ id: asContentId(3), position: 2, rapid_alias: "alpha", rapid_id: asContentId(30) }),
      ];

      const sorted = sortContentsForDisplay(contents, "rapid-alias");

      // asc: has-alias first (alpha < beta), then no-alias by rapid_id (50)
      expect(sorted.map((c) => c.id)).toEqual([3, 2, 1]);
    });

    it("desc: items without aliases come first by rapid_id desc, then aliases alphabetically desc", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_alias: null, rapid_id: asContentId(50) }),
        createContent({ id: asContentId(2), position: 1, rapid_alias: "alpha", rapid_id: asContentId(20) }),
        createContent({ id: asContentId(3), position: 2, rapid_alias: "beta", rapid_id: asContentId(30) }),
      ];

      const sorted = sortContentsForDisplay(contents, "rapid-alias", "desc");

      // desc: no-alias first (rapid_id 50 desc), then aliases desc (beta > alpha)
      expect(sorted.map((c) => c.id)).toEqual([1, 3, 2]);
    });

    it("uses rapid_id as tiebreak within same alias", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_alias: "same", rapid_id: asContentId(30) }),
        createContent({ id: asContentId(2), position: 1, rapid_alias: "same", rapid_id: asContentId(10) }),
      ];

      const sorted = sortContentsForDisplay(contents, "rapid-alias");

      // same alias → rapid_id ascending: 10 < 30
      expect(sorted.map((c) => c.id)).toEqual([2, 1]);
    });

    it("starred items always come first regardless of direction", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, rapid_alias: "zebra", is_starred: false }),
        createContent({ id: asContentId(2), position: 1, rapid_alias: "alpha", is_starred: true }),
      ];

      const sorted = sortContentsForDisplay(contents, "rapid-alias", "desc");

      // starred first even in desc
      expect(sorted[0].id).toBe(2);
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
      const contents = [
        createContent({ id: asContentId(1), position: 2 }),
        createContent({ id: asContentId(2), position: 0 }),
      ];
      const originalOrder = contents.map((c) => c.id);

      sortContentsForDisplay(contents, "manual");

      expect(contents.map((c) => c.id)).toEqual(originalOrder);
    });
  });
});
