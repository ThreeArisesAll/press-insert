import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import {
  resolveSameLibraryReorder,
  resolveSameLibraryReorderSelection,
  sortContentsForDisplay,
} from "../utils/contentReorder";

function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test content",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    note_text: overrides?.note_text ?? null,
    note_image_path: overrides?.note_image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

describe("contentReorder block selection helpers", () => {
  it("sorts display contents by star state, position, then id", () => {
    const sorted = [
      createMockContent({ id: 4, position: 0, is_starred: false }),
      createMockContent({ id: 3, position: 1, is_starred: true }),
      createMockContent({ id: 2, position: 0, is_starred: true }),
      createMockContent({ id: 1, position: 0, is_starred: true }),
    ].sort(sortContentsForDisplay);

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
