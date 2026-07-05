import { asContentId, asLibraryId } from "../types";
import { describe, it, expect } from "vitest";
import { repositionContentsAfterStarToggle, insertContentWithPositionShift } from "../utils/contentPlacement";
import type { Content } from "../types";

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
