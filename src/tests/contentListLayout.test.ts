import { describe, expect, it } from "vitest";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "../utils/contentListLayout";

describe("calculateContentListHeight", () => {
  it("returns available space after subtracting vertical paddings", () => {
    const height = calculateContentListHeight(640, 16, 16);
    expect(height).toBe(608);
  });

  it("applies target bottom gap when provided", () => {
    const height = calculateContentListHeight(640, 16, 16, MIN_CONTENT_LIST_HEIGHT, 20);
    expect(height).toBe(588);
  });

  it("supports negative calibration to slightly increase viewport height", () => {
    const height = calculateContentListHeight(640, 16, 16, MIN_CONTENT_LIST_HEIGHT, -12);
    expect(height).toBe(620);
  });

  it("uses minimum height when available space is too small", () => {
    const height = calculateContentListHeight(100, 16, 16);
    expect(height).toBe(MIN_CONTENT_LIST_HEIGHT);
  });

  it("sanitizes invalid numeric inputs", () => {
    const height = calculateContentListHeight(Number.NaN, Number.NaN, Number.POSITIVE_INFINITY);
    expect(height).toBe(MIN_CONTENT_LIST_HEIGHT);
  });
});
