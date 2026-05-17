import { describe, expect, it, vi } from "vitest";
import {
  validateMediaFile,
  saveContentImageFile,
  saveContentVideoFile,
  saveContentAudioFile,
  revokeBlobUrl,
} from "../utils/contentImage";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_AUDIO_BYTES } from "../constants/limits";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

describe("contentImage utils", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("validateMediaFile", () => {
    it("returns null for valid image file size", () => {
      const file = new File(["a".repeat(1024)], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: MAX_IMAGE_BYTES - 1 });

      expect(validateMediaFile(file, "image")).toBeNull();
    });

    it("returns error for oversized image file", () => {
      const file = new File(["a".repeat(1024)], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: MAX_IMAGE_BYTES + 1 });

      const result = validateMediaFile(file, "image");
      expect(result).not.toBeNull();
      expect(result).toContain("Image file is too large");
      expect(result).toContain("64 MB");
    });

    it("returns null for valid video file size", () => {
      const file = new File(["a".repeat(1024)], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: MAX_VIDEO_BYTES - 1 });

      expect(validateMediaFile(file, "video")).toBeNull();
    });

    it("returns error for oversized video file", () => {
      const file = new File(["a".repeat(1024)], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: MAX_VIDEO_BYTES + 1 });

      const result = validateMediaFile(file, "video");
      expect(result).not.toBeNull();
      expect(result).toContain("Video file is too large");
      expect(result).toContain("1024 MB");
    });

    it("returns null for valid audio file size", () => {
      const file = new File(["a".repeat(1024)], "test.mp3", { type: "audio/mpeg" });
      Object.defineProperty(file, "size", { value: MAX_AUDIO_BYTES - 1 });

      expect(validateMediaFile(file, "audio")).toBeNull();
    });

    it("returns error for oversized audio file", () => {
      const file = new File(["a".repeat(1024)], "test.mp3", { type: "audio/mpeg" });
      Object.defineProperty(file, "size", { value: MAX_AUDIO_BYTES + 1 });

      const result = validateMediaFile(file, "audio");
      expect(result).not.toBeNull();
      expect(result).toContain("Audio file is too large");
      expect(result).toContain("256 MB");
    });

    it("returns null for exactly maximum size", () => {
      const file = new File(["a"], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: MAX_IMAGE_BYTES });

      expect(validateMediaFile(file, "image")).toBeNull();
    });

    it("returns null for invalid media type", () => {
      const file = new File(["a"], "test.txt", { type: "text/plain" });
      // @ts-expect-error Testing invalid media type
      expect(validateMediaFile(file, "invalid")).toBeNull();
    });
  });

  describe("saveContentImageFile", () => {
    it("throws error for oversized file", async () => {
      const file = new File(["a".repeat(1024)], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: MAX_IMAGE_BYTES + 1 });

      await expect(saveContentImageFile(file)).rejects.toThrow("Image file is too large");
      expect(invoke).not.toHaveBeenCalled();
    });

    it("calls invoke for valid file", async () => {
      const file = new File(["test content"], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: 100 });

      const expectedPath = "/path/to/image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentImageFile(file);

      expect(invoke).toHaveBeenCalledWith("save_content_image", expect.anything());
      expect(result).toBe(expectedPath);
    });
  });

  describe("saveContentVideoFile", () => {
    it("throws error for oversized file", async () => {
      const file = new File(["a".repeat(1024)], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: MAX_VIDEO_BYTES + 1 });

      await expect(saveContentVideoFile(file)).rejects.toThrow("Video file is too large");
      expect(invoke).not.toHaveBeenCalled();
    });

    it("calls invoke for valid file", async () => {
      const file = new File(["test content"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 100 });

      const expectedPath = "/path/to/video.mp4";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentVideoFile(file);

      expect(invoke).toHaveBeenCalledWith("save_content_video", expect.anything());
      expect(result).toBe(expectedPath);
    });
  });

  describe("saveContentAudioFile", () => {
    it("throws error for oversized file", async () => {
      const file = new File(["a".repeat(1024)], "test.mp3", { type: "audio/mpeg" });
      Object.defineProperty(file, "size", { value: MAX_AUDIO_BYTES + 1 });

      await expect(saveContentAudioFile(file)).rejects.toThrow("Audio file is too large");
      expect(invoke).not.toHaveBeenCalled();
    });

    it("calls invoke for valid file", async () => {
      const file = new File(["test content"], "test.mp3", { type: "audio/mpeg" });
      Object.defineProperty(file, "size", { value: 100 });

      const expectedPath = "/path/to/audio.mp3";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentAudioFile(file);

      expect(invoke).toHaveBeenCalledWith("save_content_audio", expect.anything());
      expect(result).toBe(expectedPath);
    });
  });

  describe("revokeBlobUrl", () => {
    it("does nothing for null or undefined", () => {
      expect(() => {
        revokeBlobUrl(null);
        revokeBlobUrl(undefined);
      }).not.toThrow();
    });

    it("does nothing for non-blob URLs", () => {
      expect(() => {
        revokeBlobUrl("http://example.com/image.png");
        revokeBlobUrl("https://example.com/video.mp4");
      }).not.toThrow();
    });

    it("calls URL.revokeObjectURL for blob URLs", () => {
      const mockRevoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      const blobUrl = "blob:http://example.com/12345";

      revokeBlobUrl(blobUrl);

      expect(mockRevoke).toHaveBeenCalledWith(blobUrl);
      mockRevoke.mockRestore();
    });
  });
});
