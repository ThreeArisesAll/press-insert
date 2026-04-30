import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import {
  orderSearchResultStarToggleUpdates,
  orderStarToggleTargetContentIds,
  resolveStarToggleTargetContentIds,
} from "../utils/starToggle";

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
    note_image_path: overrides.note_image_path ?? null,
    tags: overrides.tags ?? [],
    is_starred: overrides.is_starred ?? false,
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

describe("starToggle utils", () => {
  it("returns the ordered selection when toggling star on a selected row", () => {
    expect(resolveStarToggleTargetContentIds(2, [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("falls back to the clicked row when it is not in the ordered selection", () => {
    expect(resolveStarToggleTargetContentIds(4, [1, 2, 3])).toEqual([4]);
  });

  it("reorders star-toggle targets to match visible list order", () => {
    expect(orderStarToggleTargetContentIds([3, 1], [1, 2, 3, 4])).toEqual([1, 3]);
  });

  it("appends missing targets after visible-order matches", () => {
    expect(orderStarToggleTargetContentIds([4, 2, 9], [1, 2, 3, 4])).toEqual([2, 4, 9]);
  });

  it("reverses global search star updates so top-most items get newest timestamps", () => {
    const contents = [
      createContent({ id: 1, text_value: "First" }),
      createContent({ id: 2, text_value: "Second" }),
      createContent({ id: 3, text_value: "Third" }),
    ];

    expect(
      orderSearchResultStarToggleUpdates(contents, "global-search-recent").map(
        (content) => content.id
      )
    ).toEqual([3, 2, 1]);
  });

  it("preserves current-library manual order for current-scope search star updates", () => {
    const contents = [
      createContent({ id: 1, text_value: "First" }),
      createContent({ id: 2, text_value: "Second" }),
      createContent({ id: 3, text_value: "Third" }),
    ];

    expect(
      orderSearchResultStarToggleUpdates(contents, "current-library-manual").map(
        (content) => content.id
      )
    ).toEqual([1, 2, 3]);
  });
});
