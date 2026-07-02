import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { getContentPlaceholder, isFileContent } from "../utils/contentType";
import { createContent } from "./helpers/contentFactory";

describe("contentType utils", () => {
  describe("getContentPlaceholder", () => {
    it("returns [File] for file type", () => {
      expect(getContentPlaceholder("file")).toBe("[File]");
    });

    it("returns [File] for text type (default)", () => {
      expect(getContentPlaceholder("text")).toBe("[File]");
    });

    it("returns [File] for undefined type", () => {
      expect(getContentPlaceholder(undefined)).toBe("[File]");
    });

    it("returns [File] for unknown type", () => {
      expect(getContentPlaceholder("unknown" as Content["content_type"])).toBe("[File]");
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
