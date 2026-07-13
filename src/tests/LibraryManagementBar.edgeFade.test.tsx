import { describe, it, expect } from "vitest";
import { computeEdgeFadeVisibility } from "../components/LibraryManagementBar";

// ============================================================================
// computeEdgeFadeVisibility pure function tests
// ============================================================================

describe("computeEdgeFadeVisibility", () => {
  it("hides both fades when there is no overflow (scrollWidth === clientWidth)", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 500, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("hides both fades when content is smaller than container (scrollWidth < clientWidth)", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 300, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("hides left fade and shows right fade when at left edge with overflow", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 1000, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(false);
  });

  it("shows left fade and hides right fade when at right edge with overflow", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 500, scrollWidth: 1000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(true);
  });

  it("shows both fades when scrolled to the middle", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 200, scrollWidth: 1000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(false);
  });

  it("hides both fades with exact 1px overflow at scrollLeft 0 (scrollLeft + clientWidth === scrollWidth - 1)", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 501, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("shows left fade and hides right fade when scrolled to end with 1px overflow", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 1, scrollWidth: 501, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(true);
  });

  it("hides both fades when all values are zero", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 0, clientWidth: 0 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("handles large scroll values correctly", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 50000, scrollWidth: 100000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(false);
  });

  it("hides right fade when scrolled to exact right edge with large values", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 99500, scrollWidth: 100000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(true);
  });
});
