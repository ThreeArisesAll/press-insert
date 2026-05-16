/**
 * Unit tests for text truncation utilities
 *
 * Tests cover:
 * - Smart truncate with word boundary detection
 * - Multi-line truncation
 * - Edge cases
 */

import { describe, it, expect } from "vitest";
import { smartTruncate, truncateAtBoundary, truncateNoteText } from "../utils/textTruncation";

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

// ============================================================================
// truncateNoteText Tests
// ============================================================================

describe("truncateNoteText", () => {
  it("should return empty string for null/empty input", () => {
    expect(truncateNoteText("")).toEqual({ text: "", truncated: false });
    expect(truncateNoteText(null as unknown as string)).toEqual({ text: "", truncated: false });
    expect(truncateNoteText(undefined as unknown as string)).toEqual({
      text: "",
      truncated: false,
    });
  });

  it("should return short CJK text unchanged", () => {
    const result = truncateNoteText("测试文本");
    expect(result.text).toBe("测试文本");
    expect(result.truncated).toBe(false);
    expect(result.text.length).toBeLessThanOrEqual(16);
  });

  it("should truncate long CJK text to 16 characters", () => {
    const longText = "这是一段很长的中文测试文本它应该被截断到十六个字符";
    const result = truncateNoteText(longText);
    expect(result.text).toBe("这是一段很长的中文测试文本它应该");
    expect(result.text.length).toBe(16);
    expect(result.truncated).toBe(true);
  });

  it("should return short English text unchanged", () => {
    const result = truncateNoteText("short note");
    expect(result.text).toBe("short note");
    expect(result.truncated).toBe(false);
  });

  it("should truncate English text to 32 characters", () => {
    const result = truncateNoteText(
      "this is a very long note text that should be truncated to thirty two chars max"
    );
    expect(result.text).toBe("this is a very long note text th");
    expect(result.text.length).toBe(32);
    expect(result.truncated).toBe(true);
  });

  it("should handle exactly 32 non-CJK characters", () => {
    const result = truncateNoteText("a".repeat(32));
    expect(result.text).toBe("a".repeat(32));
    expect(result.text.length).toBe(32);
    expect(result.truncated).toBe(false);
  });

  it("should handle exactly 16 CJK characters", () => {
    const result = truncateNoteText("一二三四五六七八九一二三四五六七");
    expect(result.text).toBe("一二三四五六七八九一二三四五六七");
    expect(result.text.length).toBe(16);
    expect(result.truncated).toBe(false);
  });

  it("should preserve mixed CJK+English text up to per-script limits", () => {
    // Counts CJK (max 16) and non-CJK (max 32) separately
    const result = truncateNoteText("hello这是一段很长的中文测试文本它需要截断");
    expect(result.text).toBe("hello这是一段很长的中文测试文本它需要");
    expect(result.text.length).toBe(21);
    expect(result.truncated).toBe(true);
  });

  it("should return full mixed text when both per-script limits are within bounds", () => {
    const result = truncateNoteText("这是一段很长中文测试文本mixed末尾英文");
    expect(result.text).toBe("这是一段很长中文测试文本mixed末尾英文");
    expect(result.text.length).toBe(21);
    expect(result.truncated).toBe(false);
  });

  it("should truncate CJK-prefixed English text when non-CJK limit is exceeded", () => {
    const result = truncateNoteText(
      "这是中文开头的英文内容very long text that goes on and on and on"
    );
    expect(result.text).toBe("这是中文开头的英文内容very long text that goes on and ");
    expect(result.text.length).toBe(43);
    expect(result.truncated).toBe(true);
  });
});
