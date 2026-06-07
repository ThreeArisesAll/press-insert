import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { getMediaPlaceholder, isMediaContent, isMediaType } from "../utils/contentType";
import { createContent } from "./helpers/contentFactory";

describe("contentType utils", () => {
  describe("getMediaPlaceholder", () => {
    it("returns [Image] for image type", () => {
      expect(getMediaPlaceholder("image")).toBe("[Image]");
    });

    it("returns [Video] for video type", () => {
      expect(getMediaPlaceholder("video")).toBe("[Video]");
    });

    it("returns [Audio] for audio type", () => {
      expect(getMediaPlaceholder("audio")).toBe("[Audio]");
    });

    it("returns [Image] for text type (default)", () => {
      expect(getMediaPlaceholder("text")).toBe("[Image]");
    });

    it("returns [Image] for undefined type", () => {
      expect(getMediaPlaceholder(undefined)).toBe("[Image]");
    });

    it("returns [Image] for unknown type", () => {
      expect(getMediaPlaceholder("unknown" as Content["content_type"])).toBe("[Image]");
    });
  });

  describe("isMediaType", () => {
    it("returns true for image", () => {
      expect(isMediaType("image")).toBe(true);
    });

    it("returns true for video", () => {
      expect(isMediaType("video")).toBe(true);
    });

    it("returns true for audio", () => {
      expect(isMediaType("audio")).toBe(true);
    });

    it("returns false for text", () => {
      expect(isMediaType("text")).toBe(false);
    });

    it("returns false for undefined", () => {
      expect(isMediaType(undefined)).toBe(false);
    });
  });

  describe("isMediaContent", () => {
    it("returns true for image content", () => {
      expect(isMediaContent(createContent({ content_type: "image" }))).toBe(true);
    });

    it("returns true for video content", () => {
      expect(isMediaContent(createContent({ content_type: "video" }))).toBe(true);
    });

    it("returns true for audio content", () => {
      expect(isMediaContent(createContent({ content_type: "audio" }))).toBe(true);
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
