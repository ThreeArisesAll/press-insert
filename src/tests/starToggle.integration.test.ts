import { asContentId, asLibraryId } from "../types";
import { describe, expect, it } from "vitest";
import { createContent } from "./helpers/contentFactory";
import { getStarToggleActionLabel, repositionContentsAfterStarToggles } from "../utils/starToggle";

describe("getStarToggleActionLabel", () => {
  it("returns 'Star' for empty target list", () => {
    expect(getStarToggleActionLabel([])).toBe("Star");
  });

  it("returns 'Star' for single unstarred content", () => {
    const content = createContent({ id: asContentId(1), is_starred: false });
    expect(getStarToggleActionLabel([content])).toBe("Star");
  });

  it("returns 'Unstar' for single starred content", () => {
    const content = createContent({ id: asContentId(1), is_starred: true });
    expect(getStarToggleActionLabel([content])).toBe("Unstar");
  });

  it("returns 'Unstar' when all targets are starred", () => {
    const contents = [createContent({ id: asContentId(1), is_starred: true }), createContent({ id: asContentId(2), is_starred: true })];
    expect(getStarToggleActionLabel(contents)).toBe("Unstar");
  });

  it("returns 'Star' when all targets are unstarred", () => {
    const contents = [createContent({ id: asContentId(1), is_starred: false }), createContent({ id: asContentId(2), is_starred: false })];
    expect(getStarToggleActionLabel(contents)).toBe("Star");
  });

  it("returns 'Toggle Star Status' for mixed star states", () => {
    const contents = [createContent({ id: asContentId(1), is_starred: true }), createContent({ id: asContentId(2), is_starred: false })];
    expect(getStarToggleActionLabel(contents)).toBe("Toggle Star Status");
  });

  it("respects translation function when provided", () => {
    const content = createContent({ id: asContentId(1), is_starred: false });
    const t = (key: string) => {
      if (key === "contentItem.starTooltip") return "收藏";
      return key;
    };
    expect(getStarToggleActionLabel([content], t)).toBe("收藏");
  });
});

describe("repositionContentsAfterStarToggles", () => {
  it("handles single content star toggle", () => {
    const existing = [
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true }),
      createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, is_starred: false }),
    ];

    const updated = [createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 2, is_starred: true, updated_at: 99 })];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = repositionContentsAfterStarToggles(existing, updated, [2]);

    const libraryContents = result.filter((c) => c.library_id === 1).sort((a, b) => a.position - b.position);

    expect(libraryContents.map((c) => c.id)).toEqual([2, 1]);
    expect(libraryContents.map((c) => c.position)).toEqual([0, 1]);
  });

  it("handles multiple content star toggles in order", () => {
    const existing = [
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true }),
      createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, is_starred: false }),
      createContent({ id: asContentId(3), library_id: asLibraryId(1), position: 2, is_starred: false }),
      createContent({ id: asContentId(4), library_id: asLibraryId(1), position: 3, is_starred: false }),
    ];

    const updated = [
      createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 4, is_starred: true, updated_at: 100 }),
      createContent({ id: asContentId(3), library_id: asLibraryId(1), position: 5, is_starred: true, updated_at: 101 }),
    ];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = repositionContentsAfterStarToggles(existing, updated, [2, 3]);

    const libraryContents = result.filter((c) => c.library_id === 1).sort((a, b) => a.position - b.position);

    expect(libraryContents.map((c) => c.id)).toEqual([2, 3, 1, 4]);
  });

  it("preserves contents from other libraries", () => {
    const existing = [
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true }),
      createContent({ id: asContentId(10), library_id: asLibraryId(2), position: 0, is_starred: false }),
    ];

    const updated = [createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 1, is_starred: false, updated_at: 99 })];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = repositionContentsAfterStarToggles(existing, updated, [1]);

    expect(result.find((c) => c.id === asContentId(10))?.library_id).toBe(2);
    expect(result.find((c) => c.id === asContentId(10))?.position).toBe(0);
  });

  it("handles empty updated contents gracefully", () => {
    const existing = [createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true })];

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = repositionContentsAfterStarToggles(existing, [], [1]);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(1);
  });

  it("handles empty target order gracefully", () => {
    const existing = [createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, is_starred: true })];

    const updated = [createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 1, is_starred: false, updated_at: 99 })];

    const result = repositionContentsAfterStarToggles(existing, updated, []);

    expect(result).toHaveLength(1);
  });
});
