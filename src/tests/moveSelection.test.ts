import { describe, expect, it } from "vitest";
import {
  resolveDeleteTargetContentIds,
  resolveInsertTargetContentIds,
  resolveMoveTargetContentIds,
} from "../utils/moveSelection";

describe("resolveMoveTargetContentIds", () => {
  it("returns the full ordered selection when move is triggered from a selected row", () => {
    expect(resolveMoveTargetContentIds(2, [3, 2, 1])).toEqual([3, 2, 1]);
  });

  it("falls back to the clicked row when move is triggered from an unselected row", () => {
    expect(resolveMoveTargetContentIds(9, [3, 2, 1])).toEqual([9]);
  });

  it("uses the same ordered-selection semantics for delete actions", () => {
    expect(resolveDeleteTargetContentIds(2, [3, 2, 1])).toEqual([3, 2, 1]);
    expect(resolveDeleteTargetContentIds(9, [3, 2, 1])).toEqual([9]);
  });

  it("uses the same ordered-selection semantics for insert actions", () => {
    expect(resolveInsertTargetContentIds(2, [3, 2, 1])).toEqual([3, 2, 1]);
    expect(resolveInsertTargetContentIds(9, [3, 2, 1])).toEqual([9]);
  });
});
