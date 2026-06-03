/**
 * Unit tests for contentReorder utilities
 *
 * Tests cover:
 * - computeSingleItemSwap: Core swap position computation logic
 * - Edge cases: missing source/target, same position, duplicates
 */

import { describe, it, expect } from "vitest";
import { computeSingleItemSwap } from "../utils/contentReorder";
import type { Content } from "../types";

function createContent(overrides: Partial<Content> & { id: number; position: number }): Content {
  return {
    library_id: 1,
    content_type: "text",
    text_value: `content-${overrides.id}`,
    image_path: null,
    video_path: null,
    audio_path: null,
    note_text: null,
    is_starred: false,
    created_at: Date.now(),
    updated_at: Date.now(),
    ...overrides,
  };
}

describe("computeSingleItemSwap", () => {
  it("swaps positions of two content items by ID", () => {
    const contents = [
      createContent({ id: 1, position: 0 }),
      createContent({ id: 2, position: 1 }),
      createContent({ id: 3, position: 2 }),
    ];

    const result = computeSingleItemSwap(1, 3, contents);

    expect(result).not.toBeNull();
    expect(result!.updated.map((c) => ({ id: c.id, position: c.position }))).toEqual([
      { id: 1, position: 2 },
      { id: 2, position: 1 },
      { id: 3, position: 0 },
    ]);
    expect(result!.positions).toEqual([
      { id: 1, position: 2 },
      { id: 3, position: 0 },
    ]);
  });

  it("returns null when source content is not found", () => {
    const contents = [createContent({ id: 1, position: 0 })];

    const result = computeSingleItemSwap(999, 1, contents);

    expect(result).toBeNull();
  });

  it("returns null when target content is not found", () => {
    const contents = [createContent({ id: 1, position: 0 })];

    const result = computeSingleItemSwap(1, 999, contents);

    expect(result).toBeNull();
  });

  it("returns null when both source and target are missing", () => {
    const contents: Content[] = [];

    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).toBeNull();
  });

  it("preserves unchanged items when swapping adjacent items", () => {
    const contents = [createContent({ id: 1, position: 0 }), createContent({ id: 2, position: 1 })];

    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).not.toBeNull();
    expect(result!.updated).toHaveLength(2);
    expect(result!.updated[0]).toMatchObject({ id: 1, position: 1 });
    expect(result!.updated[1]).toMatchObject({ id: 2, position: 0 });
  });

  it("does not mutate the original contents array", () => {
    const contents = [createContent({ id: 1, position: 0 }), createContent({ id: 2, position: 1 })];
    const originalPositions = contents.map((c) => c.position);

    computeSingleItemSwap(1, 2, contents);

    expect(contents.map((c) => c.position)).toEqual(originalPositions);
  });

  it("swaps correctly when both items have the same position value", () => {
    const contents = [createContent({ id: 1, position: 5 }), createContent({ id: 2, position: 5 })];

    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).not.toBeNull();
    expect(result!.updated.find((c) => c.id === 1)!.position).toBe(5);
    expect(result!.updated.find((c) => c.id === 2)!.position).toBe(5);
  });

  it("preserves other fields beyond position during swap", () => {
    const contents = [
      createContent({ id: 1, position: 0, text_value: "Alpha", is_starred: true }),
      createContent({ id: 2, position: 1, text_value: "Beta", is_starred: false }),
    ];

    const result = computeSingleItemSwap(1, 2, contents);

    expect(result).not.toBeNull();
    const updated1 = result!.updated.find((c) => c.id === 1);
    const updated2 = result!.updated.find((c) => c.id === 2);
    expect(updated1?.text_value).toBe("Alpha");
    expect(updated1?.is_starred).toBe(true);
    expect(updated2?.text_value).toBe("Beta");
    expect(updated2?.is_starred).toBe(false);
  });
});
