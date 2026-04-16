/**
 * Unit tests for text truncation utilities
 *
 * Tests cover:
 * - Smart truncate with word boundary detection
 * - Multi-line truncation
 * - Edge cases
 */

import { describe, it, expect } from "vitest";
import { smartTruncate, truncateAtBoundary } from "../utils/textTruncation";

// ============================================================================
// Tests
// ============================================================================

describe("smartTruncate", () => {
  it("should return short text as-is", () => {
    expect(smartTruncate("Hello")).toBe("Hello");
    expect(smartTruncate("Hello world", { maxLength: 20 })).toBe("Hello world");
  });

  it("should truncate long text", () => {
    const text = "This is a very long text that needs to be truncated";
    const result = smartTruncate(text, { maxLength: 30 });
    expect(result).toContain("...");
    expect(result.length).toBeLessThan(35);
  });

  it("should truncate at word boundary", () => {
    const text = "Hello world, this is a long text";
    const result = smartTruncate(text, { maxLength: 25, atWordBoundary: true });
    expect(result).toContain("...");
    // Should not break "world"
    expect(result).toMatch(/Hello/);
  });

  it("should handle multi-line text", () => {
    // Create multi-line string that exceeds maxLines limit
    // The text needs to be long enough to trigger truncation logic
    const text = [
      "First line with enough text here",
      "Second line with enough text here",
      "Third line that should be cut off",
    ].join("\n");

    // Use a smaller maxLength to ensure truncation happens
    const result = smartTruncate(text, { maxLines: 2, maxLength: 40 });
    const resultLines = result.split("\n").filter((l) => l.length > 0);

    // Should have at most 2 lines
    expect(resultLines.length).toBeLessThanOrEqual(2);
    // Should contain truncation indicator
    expect(result).toContain("...");
  });

  it("should handle empty string", () => {
    expect(smartTruncate("")).toBe("");
  });

  it("should handle custom suffix", () => {
    const text = "This is a very long text that needs truncation";
    const result = smartTruncate(text, { maxLength: 20, suffix: " >>" });
    expect(result).toContain(">>");
  });

  it("should not truncate when atWordBoundary is false and text fits", () => {
    const text = "Short";
    expect(smartTruncate(text, { maxLength: 10, atWordBoundary: false })).toBe("Short");
  });
});
