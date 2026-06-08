import { describe, expect, it, vi, beforeEach } from "vitest";
import { saveContentFile, replaceContentFile, saveContentFilePath, revokeBlobUrl } from "../utils/contentImage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";

describe("contentImage utils", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("saveContentFile", () => {
    it("calls invoke for valid file", async () => {
      const file = new File(["test content"], "test.pdf", { type: "application/pdf" });

      const expectedPath = "/path/to/test.pdf";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentFile(file);

      expect(invoke).toHaveBeenCalledWith("save_content_file", expect.anything());
      expect(result).toBe(expectedPath);
    });

    it("propagates errors from invoke", async () => {
      const file = new File(["test content"], "test.pdf", { type: "application/pdf" });

      vi.mocked(invoke).mockRejectedValue(new Error("disk full"));

      await expect(saveContentFile(file)).rejects.toThrow("disk full");
    });
  });

  describe("replaceContentFile", () => {
    it("calls invoke with correct parameters", async () => {
      const file = new File(["new content"], "new.pdf", { type: "application/pdf" });
      const expectedPath = "/path/to/new.pdf";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await replaceContentFile(42, file);

      expect(invoke).toHaveBeenCalledWith("replace_content_file", {
        input: { content_id: 42, file_data: expect.any(Array), file_name: "new.pdf" },
      });
      expect(result).toBe(expectedPath);
    });

    it("propagates errors from invoke", async () => {
      const file = new File(["new content"], "new.pdf", { type: "application/pdf" });
      vi.mocked(invoke).mockRejectedValue(new Error("not found"));

      await expect(replaceContentFile(42, file)).rejects.toThrow("not found");
    });
  });

  describe("saveContentFilePath", () => {
    it("calls invoke with correct parameters", async () => {
      const filePath = "/Users/test/photos/image.png";
      const expectedPath = "/Users/test/photos/image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentFilePath(filePath);

      expect(invoke).toHaveBeenCalledWith("save_content_file_path", { input: { file_path: filePath } });
      expect(result).toBe(expectedPath);
    });

    it("propagates errors from invoke", async () => {
      const filePath = "/nonexistent/file.png";
      const errorMessage = "File does not exist or cannot be accessed";
      vi.mocked(invoke).mockRejectedValue(new Error(errorMessage));

      await expect(saveContentFilePath(filePath)).rejects.toThrow(errorMessage);
    });

    it("handles Windows-style paths", async () => {
      const filePath = "C:\\Users\\test\\photos\\image.png";
      const expectedPath = "C:\\Users\\test\\photos\\image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentFilePath(filePath);

      expect(invoke).toHaveBeenCalledWith("save_content_file_path", { input: { file_path: filePath } });
      expect(result).toBe(expectedPath);
    });

    it("handles UNC paths", async () => {
      const filePath = "\\\\server\\share\\photos\\image.png";
      const expectedPath = "\\\\server\\share\\photos\\image.png";
      vi.mocked(invoke).mockResolvedValue(expectedPath);

      const result = await saveContentFilePath(filePath);

      expect(invoke).toHaveBeenCalledWith("save_content_file_path", { input: { file_path: filePath } });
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
