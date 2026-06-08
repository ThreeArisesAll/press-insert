import { describe, expect, it } from "vitest";
import {
  resolveDeleteTargetContentIds,
  resolveInsertTargetContentIds,
  resolveMoveTargetContentIds,
} from "../utils/moveSelection";

describe("resolveMoveTargetContentIds", () => {
  it("returns the full ordered selection when move is triggered from a selected row", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveMoveTargetContentIds(2, [3, 2, 1])).toEqual([3, 2, 1]);
  });

  it("falls back to the clicked row when move is triggered from an unselected row", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveMoveTargetContentIds(9, [3, 2, 1])).toEqual([9]);
  });

  it("uses the same ordered-selection semantics for delete actions", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveDeleteTargetContentIds(2, [3, 2, 1])).toEqual([3, 2, 1]);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveDeleteTargetContentIds(9, [3, 2, 1])).toEqual([9]);
  });

  it("uses the same ordered-selection semantics for insert actions", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveInsertTargetContentIds(2, [3, 2, 1])).toEqual([3, 2, 1]);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    expect(resolveInsertTargetContentIds(9, [3, 2, 1])).toEqual([9]);
  });
});
