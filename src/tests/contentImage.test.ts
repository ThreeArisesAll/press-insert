import { describe, expect, it, vi } from "vitest";
import {
  validateMediaFile,
  saveContentMediaFile,
  saveContentImageFile,
  saveContentVideoFile,
  saveContentAudioFile,
  saveContentMediaPath,
  revokeBlobUrl,
} from "../utils/contentImage";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_AUDIO_BYTES } from "../constants/limits";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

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

    // --- MIME type validation ---

    it("rejects image with non-image MIME type", () => {
      const file = new File(["a".repeat(1024)], "test.mp4", { type: "video/mp4" });
      const result = validateMediaFile(file, "image");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
      expect(result).toContain("Expected Image");
      expect(result).toContain("video/mp4");
    });

    it("rejects video with non-video MIME type", () => {
      const file = new File(["a".repeat(1024)], "test.png", { type: "image/png" });
      const result = validateMediaFile(file, "video");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
      expect(result).toContain("Expected Video");
      expect(result).toContain("image/png");
    });

    it("rejects audio with non-audio MIME type", () => {
      const file = new File(["a".repeat(1024)], "test.mp4", { type: "video/mp4" });
      const result = validateMediaFile(file, "audio");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
      expect(result).toContain("Expected Audio");
      expect(result).toContain("video/mp4");
    });

    it("rejects non-media file (PDF) when expecting image", () => {
      const file = new File(["a".repeat(1024)], "doc.pdf", { type: "application/pdf" });
      const result = validateMediaFile(file, "image");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
      expect(result).toContain("application/pdf");
    });

    // --- Extension fallback (empty file.type) ---

    it("accepts file with empty type but valid image extension", () => {
      const file = new File(["a".repeat(1024)], "photo.png", { type: "" });
      Object.defineProperty(file, "size", { value: 100 });

      expect(validateMediaFile(file, "image")).toBeNull();
    });

    it("accepts file with empty type but valid video extension", () => {
      const file = new File(["a".repeat(1024)], "clip.mp4", { type: "" });
      Object.defineProperty(file, "size", { value: 100 });

      expect(validateMediaFile(file, "video")).toBeNull();
    });

    it("accepts file with empty type but valid audio extension", () => {
      const file = new File(["a".repeat(1024)], "song.mp3", { type: "" });
      Object.defineProperty(file, "size", { value: 100 });

      expect(validateMediaFile(file, "audio")).toBeNull();
    });

    it("rejects file with empty type and wrong extension", () => {
      const file = new File(["a".repeat(1024)], "doc.pdf", { type: "" });
      const result = validateMediaFile(file, "image");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
      expect(result).toContain("pdf");
    });

    it("rejects file with empty type and no extension", () => {
      const file = new File(["a".repeat(1024)], "noextension", { type: "" });
      const result = validateMediaFile(file, "image");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
    });

    it("rejects file with empty type and no name", () => {
      const file = new File(["a".repeat(1024)], "", { type: "" });
      const result = validateMediaFile(file, "image");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
    });

    // --- MIME check runs before size check ---

    it("rejects wrong MIME type even when file is within size limit", () => {
      const file = new File(["a"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 100 });

      const result = validateMediaFile(file, "image");
      expect(result).not.toBeNull();
      expect(result).toContain("Invalid file type");
      // Must NOT mention size — MIME check should fail first
      expect(result).not.toContain("too large");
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

    it("throws error for non-image MIME type", async () => {
      const file = new File(["test content"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 100 });

      await expect(saveContentImageFile(file)).rejects.toThrow("Invalid file type");
      expect(invoke).not.toHaveBeenCalled();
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

    it("throws error for non-video MIME type", async () => {
      const file = new File(["test content"], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: 100 });

      await expect(saveContentVideoFile(file)).rejects.toThrow("Invalid file type");
      expect(invoke).not.toHaveBeenCalled();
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

    it("throws error for non-audio MIME type", async () => {
      const file = new File(["test content"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 100 });

      await expect(saveContentAudioFile(file)).rejects.toThrow("Invalid file type");
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  describe("saveContentMediaFile", () => {
    it("calls invoke with correct command for image", async () => {
      const file = new File(["test content"], "test.png", { type: "image/png" });
      Object.defineProperty(file, "size", { value: 100 });

      const expectedPath = "/path/to/image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaFile(file, "image");

      expect(invoke).toHaveBeenCalledWith("save_content_image", expect.anything());
      expect(result).toBe(expectedPath);
    });

    it("calls invoke with correct command for video", async () => {
      const file = new File(["test content"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 100 });

      const expectedPath = "/path/to/video.mp4";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaFile(file, "video");

      expect(invoke).toHaveBeenCalledWith("save_content_video", expect.anything());
      expect(result).toBe(expectedPath);
    });

    it("calls invoke with correct command for audio", async () => {
      const file = new File(["test content"], "test.mp3", { type: "audio/mpeg" });
      Object.defineProperty(file, "size", { value: 100 });

      const expectedPath = "/path/to/audio.mp3";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaFile(file, "audio");

      expect(invoke).toHaveBeenCalledWith("save_content_audio", expect.anything());
      expect(result).toBe(expectedPath);
    });

    it("throws error for invalid file type", async () => {
      const file = new File(["test content"], "test.mp4", { type: "video/mp4" });
      Object.defineProperty(file, "size", { value: 100 });

      await expect(saveContentMediaFile(file, "image")).rejects.toThrow("Invalid file type");
      expect(invoke).not.toHaveBeenCalled();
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

  describe("saveContentMediaPath", () => {
    it("calls invoke with correct parameters for image", async () => {
      const filePath = "/Users/test/photos/image.png";
      const expectedPath = "/Users/test/photos/image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaPath(filePath, "image");

      expect(invoke).toHaveBeenCalledWith("save_content_media_path", {
        input: { file_path: filePath, media_type: "image" },
      });
      expect(result).toBe(expectedPath);
    });

    it("calls invoke with correct parameters for video", async () => {
      const filePath = "/Users/test/videos/video.mp4";
      const expectedPath = "/Users/test/videos/video.mp4";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaPath(filePath, "video");

      expect(invoke).toHaveBeenCalledWith("save_content_media_path", {
        input: { file_path: filePath, media_type: "video" },
      });
      expect(result).toBe(expectedPath);
    });

    it("calls invoke with correct parameters for audio", async () => {
      const filePath = "/Users/test/music/song.mp3";
      const expectedPath = "/Users/test/music/song.mp3";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaPath(filePath, "audio");

      expect(invoke).toHaveBeenCalledWith("save_content_media_path", {
        input: { file_path: filePath, media_type: "audio" },
      });
      expect(result).toBe(expectedPath);
    });

    it("propagates errors from invoke", async () => {
      const filePath = "/nonexistent/file.png";
      const errorMessage = "File does not exist or cannot be accessed";
      vi.mocked(invoke).mockRejectedValue(new Error(errorMessage));

      await expect(saveContentMediaPath(filePath, "image")).rejects.toThrow(errorMessage);
    });

    it("handles Windows-style paths", async () => {
      const filePath = "C:\\Users\\test\\photos\\image.png";
      const expectedPath = "C:\\Users\\test\\photos\\image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaPath(filePath, "image");

      expect(invoke).toHaveBeenCalledWith("save_content_media_path", {
        input: { file_path: filePath, media_type: "image" },
      });
      expect(result).toBe(expectedPath);
    });

    it("handles UNC paths", async () => {
      const filePath = "\\\\server\\share\\photos\\image.png";
      const expectedPath = "\\\\server\\share\\photos\\image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentMediaPath(filePath, "image");

      expect(invoke).toHaveBeenCalledWith("save_content_media_path", {
        input: { file_path: filePath, media_type: "image" },
      });
      expect(result).toBe(expectedPath);
    });
  });
});
