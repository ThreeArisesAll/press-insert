import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { contentTypeRegistry, getContentPlaceholder, isFileContent } from "../utils/contentType";
import { createContent } from "./helpers/contentFactory";

describe("contentType utils", () => {
  describe("getContentPlaceholder", () => {
    it("returns [File] for file type", () => {
      expect(getContentPlaceholder("file")).toBe("[File]");
    });

    it("returns empty string for text type", () => {
      expect(getContentPlaceholder("text")).toBe("");
    });

    it("returns [URL] for url type", () => {
      expect(getContentPlaceholder("url")).toBe("[URL]");
    });

    it("returns [File] for undefined type", () => {
      expect(getContentPlaceholder(undefined)).toBe("[File]");
    });

    it("returns [File] for unknown type", () => {
      expect(getContentPlaceholder("unknown" as Content["content_type"])).toBe("[File]");
    });
  });

  describe("contentTypeRegistry.isFile", () => {
    it("returns true for file", () => {
      expect(contentTypeRegistry.isFile("file")).toBe(true);
    });

    it("returns false for url", () => {
      expect(contentTypeRegistry.isFile("url")).toBe(false);
    });

    it("returns false for text", () => {
      expect(contentTypeRegistry.isFile("text")).toBe(false);
    });

    it("returns false for unknown", () => {
      expect(contentTypeRegistry.isFile("unknown")).toBe(false);
    });
  });

  describe("isFileContent", () => {
    it("returns true for file content", () => {
      expect(isFileContent(createContent({ content_type: "file" }))).toBe(true);
    });

    it("returns false for url content", () => {
      expect(isFileContent(createContent({ content_type: "url" }))).toBe(false);
    });

    it("returns false for text content", () => {
      expect(isFileContent(createContent({ content_type: "text" }))).toBe(false);
    });

    it("returns false for null", () => {
      expect(isFileContent(null)).toBe(false);
    });

    it("returns false for undefined", () => {
      expect(isFileContent(undefined as unknown as Content)).toBe(false);
    });
  });
});
