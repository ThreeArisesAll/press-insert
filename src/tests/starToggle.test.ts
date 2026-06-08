import { asContentId, asLibraryId } from "../types";
import { describe, expect, it } from "vitest";
import { createContent } from "./helpers/contentFactory";
import {
  orderSearchResultStarToggleUpdates,
  orderStarToggleTargetContentIds,
  resolveStarToggleTargetContentIds,
} from "../utils/starToggle";

describe("starToggle utils", () => {
  it("returns the ordered selection when toggling star on a selected row", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveStarToggleTargetContentIds(2, [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("falls back to the clicked row when it is not in the ordered selection", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveStarToggleTargetContentIds(4, [1, 2, 3])).toEqual([4]);
  });

  it("reorders star-toggle targets to match visible list order", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(orderStarToggleTargetContentIds([3, 1], [1, 2, 3, 4])).toEqual([1, 3]);
  });

  it("appends missing targets after visible-order matches", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(orderStarToggleTargetContentIds([4, 2, 9], [1, 2, 3, 4])).toEqual([2, 4, 9]);
  });

  it("reverses global search star updates so top-most items get newest timestamps", () => {
    const contents = [
      createContent({ id: asContentId(1), text_value: "First" }),
      createContent({ id: asContentId(2), text_value: "Second" }),
      createContent({ id: asContentId(3), text_value: "Third" }),
    ];

    expect(orderSearchResultStarToggleUpdates(contents, "global-search-recent").map((content) => content.id)).toEqual([
      3, 2, 1,
    ]);
  });

  it("preserves current-library manual order for current-scope search star updates", () => {
    const contents = [
      createContent({ id: asContentId(1), text_value: "First" }),
      createContent({ id: asContentId(2), text_value: "Second" }),
      createContent({ id: asContentId(3), text_value: "Third" }),
    ];

    expect(orderSearchResultStarToggleUpdates(contents, "current-library-manual").map((content) => content.id)).toEqual(
      [1, 2, 3],
    );
  });
});
