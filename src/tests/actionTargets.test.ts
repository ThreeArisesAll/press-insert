import { describe, expect, it } from "vitest";
import { resolveOrderedSelectionActionContentIds } from "../utils/actionTargets";

describe("resolveOrderedSelectionActionContentIds", () => {
  it("returns the full ordered selection when action is triggered from a selected row", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveOrderedSelectionActionContentIds(2, [3, 2, 1])).toEqual([3, 2, 1]);
  });

  it("falls back to the clicked row when action is triggered from an unselected row", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveOrderedSelectionActionContentIds(9, [3, 2, 1])).toEqual([9]);
  });
});
