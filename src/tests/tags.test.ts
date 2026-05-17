import { describe, expect, it } from "vitest";
import { normalizeTag, normalizeTags, parseTagsInput, formatTagsInput } from "../utils/tags";
import { MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../constants/limits";

describe("tags utils", () => {
  describe("normalizeTag", () => {
    it("trims whitespace from tag", () => {
      expect(normalizeTag("  hello  ")).toBe("hello");
    });

    it("removes leading hashes", () => {
      expect(normalizeTag("#test")).toBe("test");
      expect(normalizeTag("##test")).toBe("test");
    });

    it("converts to lowercase", () => {
      expect(normalizeTag("HELLO")).toBe("hello");
    });

    it("truncates long tags", () => {
      const longTag = "a".repeat(MAX_TAG_LENGTH + 100);
      const result = normalizeTag(longTag);
      expect(result.length).toBe(MAX_TAG_LENGTH);
    });

    it("returns empty string for whitespace-only tags", () => {
      expect(normalizeTag("   ")).toBe("");
    });
  });

  describe("normalizeTags", () => {
    it("removes duplicate tags", () => {
      expect(normalizeTags(["test", "TEST", "Test"])).toEqual(["test"]);
    });

    it("skips empty tags", () => {
      expect(normalizeTags(["", "test", ""])).toEqual(["test"]);
    });

    it("limits to MAX_TAGS_PER_CONTENT", () => {
      const manyTags = Array.from({ length: MAX_TAGS_PER_CONTENT + 10 }, (_, i) => `tag${i}`);
      const result = normalizeTags(manyTags);
      expect(result.length).toBe(MAX_TAGS_PER_CONTENT);
    });

    it("normalizes each tag individually", () => {
      expect(normalizeTags(["  #HELLO  ", "  #TEST  "])).toEqual(["hello", "test"]);
    });
  });

  describe("parseTagsInput", () => {
    it("parses comma-separated tags", () => {
      expect(parseTagsInput("tag1, tag2, tag3")).toEqual(["tag1", "tag2", "tag3"]);
    });

    it("parses semicolon-separated tags", () => {
      expect(parseTagsInput("tag1; tag2; tag3")).toEqual(["tag1", "tag2", "tag3"]);
    });

    it("parses newline-separated tags", () => {
      expect(parseTagsInput("tag1\ntag2\ntag3")).toEqual(["tag1", "tag2", "tag3"]);
    });

    it("parses Chinese comma-separated tags", () => {
      expect(parseTagsInput("tag1，tag2，tag3")).toEqual(["tag1", "tag2", "tag3"]);
    });

    it("handles mixed separators", () => {
      expect(parseTagsInput("tag1, tag2; tag3\ntag4，tag5")).toEqual([
        "tag1",
        "tag2",
        "tag3",
        "tag4",
        "tag5",
      ]);
    });

    it("trims and normalizes tags", () => {
      expect(parseTagsInput("  #HELLO  ,  #WORLD  ")).toEqual(["hello", "world"]);
    });

    it("returns empty array for empty input", () => {
      expect(parseTagsInput("")).toEqual([]);
    });
  });

  describe("formatTagsInput", () => {
    it("formats tags as comma-separated string", () => {
      expect(formatTagsInput(["tag1", "tag2", "tag3"])).toBe("tag1, tag2, tag3");
    });

    it("returns empty string for undefined", () => {
      expect(formatTagsInput(undefined)).toBe("");
    });

    it("returns empty string for empty array", () => {
      expect(formatTagsInput([])).toBe("");
    });
  });
});
