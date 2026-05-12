import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { getMediaPlaceholder, isMediaContent, isMediaType } from "../utils/contentType";

const createContent = (contentType: Content["content_type"]): Content => ({
  id: 1,
  library_id: 1,
  content_type: contentType,
  text_value: contentType === "text" ? "test" : null,
  image_path: contentType === "image" ? "/path/to/image.png" : null,
  is_starred: false,
  position: 0,
  created_at: Date.now(),
  updated_at: Date.now(),
});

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
      expect(isMediaContent(createContent("image"))).toBe(true);
    });

    it("returns true for video content", () => {
      expect(isMediaContent(createContent("video"))).toBe(true);
    });

    it("returns true for audio content", () => {
      expect(isMediaContent(createContent("audio"))).toBe(true);
    });

    it("returns false for text content", () => {
      expect(isMediaContent(createContent("text"))).toBe(false);
    });

    it("returns false for null", () => {
      expect(isMediaContent(null)).toBe(false);
    });

    it("returns false for undefined", () => {
      expect(isMediaContent(undefined as unknown as Content)).toBe(false);
    });
  });
});
