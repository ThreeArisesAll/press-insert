import { describe, expect, it, vi } from "vitest";
import { validateMediaFile, revokeBlobUrl } from "../utils/contentImage";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_AUDIO_BYTES } from "../constants/limits";

describe("contentImage utils", () => {
  describe("validateMediaFile", () => {
    it("returns null for valid image file", () => {
      const file = new File(["test"], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: 1024 });
      expect(validateMediaFile(file, "image")).toBeNull();
    });

    it("returns null for valid video file", () => {
      const file = new File(["test"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 1024 });
      expect(validateMediaFile(file, "video")).toBeNull();
    });

    it("returns null for valid audio file", () => {
      const file = new File(["test"], "test.mp3", { type: "audio/mpeg" });
      Object.defineProperty(file, "size", { value: 1024 });
      expect(validateMediaFile(file, "audio")).toBeNull();
    });

    it("returns error for oversized image file", () => {
      const file = new File(["test"], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: MAX_IMAGE_BYTES + 1 });
      const result = validateMediaFile(file, "image");
      expect(result).toContain("too large");
      expect(result).toContain("Image");
    });

    it("returns error for oversized video file", () => {
      const file = new File(["test"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: MAX_VIDEO_BYTES + 1 });
      const result = validateMediaFile(file, "video");
      expect(result).toContain("too large");
      expect(result).toContain("Video");
    });

    it("returns error for oversized audio file", () => {
      const file = new File(["test"], "test.mp3", { type: "audio/mpeg" });
      Object.defineProperty(file, "size", { value: MAX_AUDIO_BYTES + 1 });
      const result = validateMediaFile(file, "audio");
      expect(result).toContain("too large");
      expect(result).toContain("Audio");
    });

    it("returns null for file exactly at limit", () => {
      const file = new File(["test"], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: MAX_IMAGE_BYTES });
      expect(validateMediaFile(file, "image")).toBeNull();
    });
  });

  describe("revokeBlobUrl", () => {
    it("does nothing for null or undefined", () => {
      expect(() => revokeBlobUrl(null)).not.toThrow();
      expect(() => revokeBlobUrl(undefined)).not.toThrow();
    });

    it("does nothing for non-blob URLs", () => {
      expect(() => revokeBlobUrl("https://example.com")).not.toThrow();
    });

    it("calls revokeObjectURL for blob URLs", () => {
      const originalRevoke = URL.revokeObjectURL;
      URL.revokeObjectURL = vi.fn();

      revokeBlobUrl("blob:http://example.com/abc123");
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:http://example.com/abc123");

      URL.revokeObjectURL = originalRevoke;
    });
  });
});
