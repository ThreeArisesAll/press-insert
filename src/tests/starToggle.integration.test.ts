import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { getStarToggleActionLabel, repositionContentsAfterStarToggles } from "../utils/starToggle";

function createContent(overrides: Partial<Content>): Content {
  return {
    id: overrides.id ?? 1,
    rapid_id: overrides.rapid_id ?? overrides.id ?? 1,
    library_id: overrides.library_id ?? 1,
    content_type: overrides.content_type ?? "text",
    text_value: overrides.text_value ?? "example",
    image_path: overrides.image_path ?? null,
    video_path: overrides.video_path ?? null,
    audio_path: overrides.audio_path ?? null,
    note_text: overrides.note_text ?? null,
    tags: overrides.tags ?? [],
    is_starred: overrides.is_starred ?? false,
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

describe("getStarToggleActionLabel", () => {
  it("returns 'Star' for empty target list", () => {
    expect(getStarToggleActionLabel([])).toBe("Star");
  });

  it("returns 'Star' for single unstarred content", () => {
    const content = createContent({ id: 1, is_starred: false });
    expect(getStarToggleActionLabel([content])).toBe("Star");
  });

  it("returns 'Unstar' for single starred content", () => {
    const content = createContent({ id: 1, is_starred: true });
    expect(getStarToggleActionLabel([content])).toBe("Unstar");
  });

  it("returns 'Unstar' when all targets are starred", () => {
    const contents = [
      createContent({ id: 1, is_starred: true }),
      createContent({ id: 2, is_starred: true }),
    ];
    expect(getStarToggleActionLabel(contents)).toBe("Unstar");
  });

  it("returns 'Star' when all targets are unstarred", () => {
    const contents = [
      createContent({ id: 1, is_starred: false }),
      createContent({ id: 2, is_starred: false }),
    ];
    expect(getStarToggleActionLabel(contents)).toBe("Star");
  });

  it("returns 'Toggle Star Status' for mixed star states", () => {
    const contents = [
      createContent({ id: 1, is_starred: true }),
      createContent({ id: 2, is_starred: false }),
    ];
    expect(getStarToggleActionLabel(contents)).toBe("Toggle Star Status");
  });

  it("respects translation function when provided", () => {
    const content = createContent({ id: 1, is_starred: false });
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
      createContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
    ];

    const updated = [
      createContent({ id: 2, library_id: 1, position: 2, is_starred: true, updated_at: 99 }),
    ];

    const result = repositionContentsAfterStarToggles(existing, updated, [2]);

    const libraryContents = result
      .filter((c) => c.library_id === 1)
      .sort((a, b) => a.position - b.position);

    expect(libraryContents.map((c) => c.id)).toEqual([2, 1]);
    expect(libraryContents.map((c) => c.position)).toEqual([0, 1]);
  });

  it("handles multiple content star toggles in order", () => {
    const existing = [
      createContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
      createContent({ id: 3, library_id: 1, position: 2, is_starred: false }),
      createContent({ id: 4, library_id: 1, position: 3, is_starred: false }),
    ];

    const updated = [
      createContent({ id: 2, library_id: 1, position: 4, is_starred: true, updated_at: 100 }),
      createContent({ id: 3, library_id: 1, position: 5, is_starred: true, updated_at: 101 }),
    ];

    const result = repositionContentsAfterStarToggles(existing, updated, [2, 3]);

    const libraryContents = result
      .filter((c) => c.library_id === 1)
      .sort((a, b) => a.position - b.position);

    expect(libraryContents.map((c) => c.id)).toEqual([2, 3, 1, 4]);
  });

  it("preserves contents from other libraries", () => {
    const existing = [
      createContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createContent({ id: 10, library_id: 2, position: 0, is_starred: false }),
    ];

    const updated = [
      createContent({ id: 1, library_id: 1, position: 1, is_starred: false, updated_at: 99 }),
    ];

    const result = repositionContentsAfterStarToggles(existing, updated, [1]);

    expect(result.find((c) => c.id === 10)?.library_id).toBe(2);
    expect(result.find((c) => c.id === 10)?.position).toBe(0);
  });

  it("handles empty updated contents gracefully", () => {
    const existing = [createContent({ id: 1, library_id: 1, position: 0, is_starred: true })];

    const result = repositionContentsAfterStarToggles(existing, [], [1]);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(1);
  });

  it("handles empty target order gracefully", () => {
    const existing = [createContent({ id: 1, library_id: 1, position: 0, is_starred: true })];

    const updated = [
      createContent({ id: 1, library_id: 1, position: 1, is_starred: false, updated_at: 99 }),
    ];

    const result = repositionContentsAfterStarToggles(existing, updated, []);

    expect(result).toHaveLength(1);
  });
});
