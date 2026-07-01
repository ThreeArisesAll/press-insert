import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { getMediaPlaceholder, isMediaContent, isMediaType } from "../utils/contentType";
import { createContent } from "./helpers/contentFactory";

describe("contentType utils", () => {
  describe("getMediaPlaceholder", () => {
    it("returns [File] for file type", () => {
      expect(getMediaPlaceholder("file")).toBe("[File]");
    });

    it("returns [File] for text type (default)", () => {
      expect(getMediaPlaceholder("text")).toBe("[File]");
    });

    it("returns [File] for undefined type", () => {
      expect(getMediaPlaceholder(undefined)).toBe("[File]");
    });

    it("returns [File] for unknown type", () => {
      expect(getMediaPlaceholder("unknown" as Content["content_type"])).toBe("[File]");
    });
  });

  describe("isMediaType", () => {
    it("returns true for file", () => {
      expect(isMediaType("file")).toBe(true);
    });

    it("returns false for url", () => {
      expect(isMediaType("url")).toBe(false);
    });

    it("returns false for text", () => {
      expect(isMediaType("text")).toBe(false);
    });

    it("returns false for undefined", () => {
      expect(isMediaType(undefined)).toBe(false);
    });
  });

  describe("isMediaContent", () => {
    it("returns true for file content", () => {
      expect(isMediaContent(createContent({ content_type: "file" }))).toBe(true);
    });

    it("returns false for url content", () => {
      expect(isMediaContent(createContent({ content_type: "url" }))).toBe(false);
    });

    it("returns false for text content", () => {
      expect(isMediaContent(createContent({ content_type: "text" }))).toBe(false);
    });

    it("returns false for null", () => {
      expect(isMediaContent(null)).toBe(false);
    });

    it("returns false for undefined", () => {
      expect(isMediaContent(undefined as unknown as Content)).toBe(false);
    });
  });
});
