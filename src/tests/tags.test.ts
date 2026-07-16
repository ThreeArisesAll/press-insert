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

    it("returns empty string for whitespace-only tags", () => {
      expect(normalizeTag("   ")).toBe("");
    });
  });

  describe("normalizeTags", () => {
    it("removes duplicate tags", () => {
      const result = normalizeTags(["test", "TEST", "Test"]);
      expect(result.tags).toEqual(["test"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("skips empty tags", () => {
      const result = normalizeTags(["", "test", ""]);
      expect(result.tags).toEqual(["test"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("limits to MAX_TAGS_PER_CONTENT and warns when exceeded", () => {
      const manyTags = Array.from({ length: MAX_TAGS_PER_CONTENT + 10 }, (_, i) => `tag${i}`);
      const result = normalizeTags(manyTags);
      expect(result.tags.length).toBe(MAX_TAGS_PER_CONTENT);
      expect(result.hasInvalidTag).toBe(true);
    });

    it("reports invalid tags", () => {
      const longTag = "a".repeat(MAX_TAG_LENGTH + 100);
      const result = normalizeTags([longTag]);
      expect(result.tags.length).toBe(0);
      expect(result.hasInvalidTag).toBe(true);
    });

    it("normalizes each tag individually", () => {
      const result = normalizeTags(["  #HELLO  ", "  #TEST  "]);
      expect(result.tags).toEqual(["hello", "test"]);
      expect(result.hasInvalidTag).toBe(false);
    });
  });

  describe("parseTagsInput", () => {
    it("parses comma-separated tags", () => {
      const result = parseTagsInput("tag1, tag2, tag3");
      expect(result.tags).toEqual(["tag1", "tag2", "tag3"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("parses semicolon-separated tags", () => {
      const result = parseTagsInput("tag1; tag2; tag3");
      expect(result.tags).toEqual(["tag1", "tag2", "tag3"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("parses newline-separated tags", () => {
      const result = parseTagsInput("tag1\ntag2\ntag3");
      expect(result.tags).toEqual(["tag1", "tag2", "tag3"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("parses Chinese comma-separated tags", () => {
      const result = parseTagsInput("tag1，tag2，tag3");
      expect(result.tags).toEqual(["tag1", "tag2", "tag3"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("handles mixed separators", () => {
      const result = parseTagsInput("tag1, tag2; tag3\ntag4，tag5");
      expect(result.tags).toEqual(["tag1", "tag2", "tag3", "tag4", "tag5"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("trims and normalizes tags", () => {
      const result = parseTagsInput("  #HELLO  ,  #WORLD  ");
      expect(result.tags).toEqual(["hello", "world"]);
      expect(result.hasInvalidTag).toBe(false);
    });

    it("returns empty array for empty input", () => {
      const result = parseTagsInput("");
      expect(result.tags).toEqual([]);
      expect(result.hasInvalidTag).toBe(false);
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
