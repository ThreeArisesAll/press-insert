import { asContentId } from "../types";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { buildContentInputBase, persistMediaFiles } from "../components/modals/shared/contentInputBuilder";

vi.mock("../utils/contentImage", () => ({
  saveContentFile: vi.fn(),
  replaceContentFile: vi.fn(),
  saveContentFilePath: vi.fn(),
}));

import { saveContentFile, replaceContentFile, saveContentFilePath } from "../utils/contentImage";

const mockedSave = vi.mocked(saveContentFile);
const mockedReplace = vi.mocked(replaceContentFile);
const mockedSavePath = vi.mocked(saveContentFilePath);

describe("buildContentInputBase", () => {
  it("builds input for text content type", () => {
    const result = buildContentInputBase("text", "hello world", "a note", { filePath: null });

    expect(result).toEqual({
      text_value: "hello world",
      file_path: null,
      note_text: "a note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("builds input for file content type", () => {
    const result = buildContentInputBase("file", "", "file note", { filePath: "/path/to/file.pdf" });

    expect(result).toEqual({
      text_value: null,
      file_path: "/path/to/file.pdf",
      note_text: "file note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("builds input for url content type with urlFields", () => {
    const result = buildContentInputBase(
      "url",
      "",
      "url note",
      { filePath: null },
      { urlValue: "https://example.com", thumbnailPath: "/thumb.png" },
    );

    expect(result).toEqual({
      text_value: null,
      file_path: null,
      note_text: "url note",
      url_value: "https://example.com",
      thumbnail_path: "/thumb.png",
    });
  });

  it("builds input for url content type without urlFields", () => {
    const result = buildContentInputBase("url", "", "url note", { filePath: null });

    expect(result).toEqual({
      text_value: null,
      file_path: null,
      note_text: "url note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("trims note text and converts empty to null", () => {
    const result = buildContentInputBase("text", "hello", "   ", { filePath: null });

    expect(result.note_text).toBeNull();
  });

  it("preserves non-empty trimmed note text", () => {
    const result = buildContentInputBase("text", "hello", "  valid note  ", { filePath: null });

    expect(result.note_text).toBe("valid note");
  });
});

describe("persistMediaFiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Create mode ──────────────────────────────────────────────────

  describe("create mode", () => {
    it("returns null paths for text content type", async () => {
      const result = await persistMediaFiles({
        contentType: "text",
        isDesktopApp: true,
        mode: "create",
        selectedFile: null,
        filePath: "",
      });

      expect(result).toEqual({ filePath: null });
    });

    it("returns null paths for url content type", async () => {
      const result = await persistMediaFiles({
        contentType: "url",
        isDesktopApp: true,
        mode: "create",
        selectedFile: null,
        filePath: "",
      });

      expect(result).toEqual({ filePath: null });
    });

    it("returns null when file is missing on desktop", async () => {
      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: true,
        mode: "create",
        selectedFile: null,
        filePath: "",
      });

      expect(result).toBeNull();
    });

    it("saves file on desktop and returns path", async () => {
      const file = new File(["data"], "doc.pdf", { type: "application/pdf" });
      mockedSave.mockResolvedValue("/saved/doc.pdf");

      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: true,
        mode: "create",
        selectedFile: file,
        filePath: "",
      });

      expect(result).toEqual({ filePath: "/saved/doc.pdf" });
      expect(mockedSave).toHaveBeenCalledWith(file);
    });

    it("uses reference strategy when File has Tauri path", async () => {
      // Simulate Tauri's extended File object with a real filesystem path
      const file = new File(["data"], "photo.jpg", { type: "image/jpeg" });
      Object.defineProperty(file, "path", { value: "/Users/test/photo.jpg" });
      mockedSavePath.mockResolvedValue("/Users/test/photo.jpg");

      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: true,
        mode: "create",
        selectedFile: file,
        filePath: "",
      });

      expect(result).toEqual({ filePath: "/Users/test/photo.jpg" });
      expect(mockedSavePath).toHaveBeenCalledWith("/Users/test/photo.jpg");
      expect(mockedSave).not.toHaveBeenCalled();
    });

    it("returns null when save fails on desktop", async () => {
      const file = new File(["data"], "doc.pdf", { type: "application/pdf" });
      mockedSave.mockRejectedValue(new Error("disk full"));

      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: true,
        mode: "create",
        selectedFile: file,
        filePath: "",
      });

      expect(result).toBeNull();
    });

    it("uses file name on web", async () => {
      const file = new File(["data"], "doc.pdf", { type: "application/pdf" });

      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: false,
        mode: "create",
        selectedFile: file,
        filePath: "",
      });

      expect(result).toEqual({ filePath: "doc.pdf" });
    });

    it("uses filePath as fallback on web when no file", async () => {
      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: false,
        mode: "create",
        selectedFile: null,
        filePath: "/existing/path.pdf",
      });

      expect(result).toEqual({ filePath: "/existing/path.pdf" });
    });
  });

  // ── Edit mode ────────────────────────────────────────────────────

  describe("edit mode", () => {
    it("returns existing paths for text content type", async () => {
      const result = await persistMediaFiles({
        contentType: "text",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(1),
        existingPaths: { filePath: "/old/file.pdf" },
        selectedFile: null,
        filePath: "/old/file.pdf",
      });

      expect(result).toEqual({ filePath: "/old/file.pdf" });
    });

    it("returns existing paths when no new file is selected", async () => {
      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(1),
        existingPaths: { filePath: "/old/file.pdf" },
        selectedFile: null,
        filePath: "/old/file.pdf",
      });

      expect(result).toEqual({ filePath: "/old/file.pdf" });
    });

    it("replaces file on desktop and returns updated path", async () => {
      const file = new File(["data"], "new.pdf", { type: "application/pdf" });
      mockedSave.mockResolvedValue("/new.pdf");

      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { filePath: "/old/file.pdf" },
        selectedFile: file,
        filePath: "/old/file.pdf",
      });

      expect(result).toEqual({ filePath: "/new.pdf" });
      expect(mockedSave).toHaveBeenCalledWith(file);
    });

    it("uses reference strategy in edit mode when File has Tauri path", async () => {
      const file = new File(["data"], "new.pdf", { type: "application/pdf" });
      Object.defineProperty(file, "path", { value: "/Users/docs/new.pdf" });
      mockedSavePath.mockResolvedValue("/Users/docs/new.pdf");

      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { filePath: "/old/file.pdf" },
        selectedFile: file,
        filePath: "/old/file.pdf",
      });

      expect(result).toEqual({ filePath: "/Users/docs/new.pdf" });
      expect(mockedSavePath).toHaveBeenCalledWith("/Users/docs/new.pdf");
      expect(mockedSave).not.toHaveBeenCalled();
    });

    it("uses file name on web in edit mode", async () => {
      const file = new File(["data"], "new.pdf", { type: "application/pdf" });

      const result = await persistMediaFiles({
        contentType: "file",
        isDesktopApp: false,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { filePath: "/old/file.pdf" },
        selectedFile: file,
        filePath: "/old/file.pdf",
      });

      expect(result).toEqual({ filePath: "new.pdf" });
    });
  });
});
