import { asContentId } from "../types";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { buildContentInputBase, persistMediaFiles } from "../components/modals/shared/contentInputBuilder";
import { initVideoExtensions } from "../utils/videoCompatibility";

beforeEach(() => {
  initVideoExtensions({
    canonical: ["mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv"],
    playable: ["mp4", "mov", "m4v"],
  });
});

vi.mock("../utils/contentFile", () => ({ saveContentFile: vi.fn(), saveContentFilePath: vi.fn() }));

const mockEnqueue = vi.fn();
vi.mock("../store", () => ({ useNotificationStore: { getState: () => ({ enqueue: mockEnqueue }) } }));

vi.mock("../lib/ipc", () => ({ probeVideoCodec: vi.fn() }));

import { saveContentFile, saveContentFilePath } from "../utils/contentFile";
import { probeVideoCodec } from "../lib/ipc";

const mockedSave = vi.mocked(saveContentFile);
const mockedSavePath = vi.mocked(saveContentFilePath);
const mockedProbe = vi.mocked(probeVideoCodec);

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

        mode: "create",
        selectedFile: null,
        filePath: "",
      });

      expect(result).toEqual({ filePath: null });
    });

    it("returns null paths for url content type", async () => {
      const result = await persistMediaFiles({
        contentType: "url",

        mode: "create",
        selectedFile: null,
        filePath: "",
      });

      expect(result).toEqual({ filePath: null });
    });

    it("returns null when file is missing on desktop", async () => {
      const result = await persistMediaFiles({
        contentType: "file",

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

        mode: "create",
        selectedFile: file,
        filePath: "",
      });

      expect(result).toEqual({ filePath: "/saved/doc.pdf" });
      expect(mockedSave).toHaveBeenCalledWith(file);
    });

    it("uses reference strategy when tauriFilePath is set", async () => {
      mockedSavePath.mockResolvedValue("/Users/test/photo.jpg");

      const result = await persistMediaFiles({
        contentType: "file",

        mode: "create",
        selectedFile: null,
        filePath: "",
        tauriFilePath: "/Users/test/photo.jpg",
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

        mode: "create",
        selectedFile: file,
        filePath: "",
      });

      expect(result).toBeNull();
    });
  });

  // ── Edit mode ────────────────────────────────────────────────────

  describe("edit mode", () => {
    it("returns existing paths for text content type", async () => {
      const result = await persistMediaFiles({
        contentType: "text",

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

        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { filePath: "/old/file.pdf" },
        selectedFile: file,
        filePath: "/old/file.pdf",
      });

      expect(result).toEqual({ filePath: "/new.pdf" });
      expect(mockedSave).toHaveBeenCalledWith(file);
    });

    it("uses reference strategy in edit mode when tauriFilePath is set", async () => {
      mockedSavePath.mockResolvedValue("/Users/docs/new.pdf");

      const result = await persistMediaFiles({
        contentType: "file",

        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { filePath: "/old/file.pdf" },
        selectedFile: null,
        filePath: "/old/file.pdf",
        tauriFilePath: "/Users/docs/new.pdf",
      });

      expect(result).toEqual({ filePath: "/Users/docs/new.pdf" });
      expect(mockedSavePath).toHaveBeenCalledWith("/Users/docs/new.pdf");
      expect(mockedSave).not.toHaveBeenCalled();
    });
  });

  // ── Video codec probe integration ───────────────────────────────

  describe("video codec probe", () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it("does not probe non-video files referenced via tauriFilePath", async () => {
      mockedSavePath.mockResolvedValue("/Users/docs/report.pdf");

      await persistMediaFiles({
        contentType: "file",
        mode: "create",
        selectedFile: null,
        filePath: "",
        tauriFilePath: "/Users/docs/report.pdf",
      });

      expect(mockedProbe).not.toHaveBeenCalled();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("enqueues a notification when a video probe returns warnings", async () => {
      mockedSavePath.mockResolvedValue("/Users/me/clip.mp4");
      mockedProbe.mockResolvedValue({
        warnings: [
          { code: "no_faststart", message: "metadata at end" },
          { code: "av1", message: "av1 may stutter" },
        ],
      });

      const result = await persistMediaFiles({
        contentType: "file",
        mode: "create",
        selectedFile: null,
        filePath: "",
        tauriFilePath: "/Users/me/clip.mp4",
      });

      expect(result).toEqual({ filePath: "/Users/me/clip.mp4" });
      expect(mockedProbe).toHaveBeenCalledWith("/Users/me/clip.mp4");
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      expect(mockEnqueue).toHaveBeenCalledWith({ message: "metadata at end\nav1 may stutter", type: "info" });
    });

    it("does not enqueue when video probe returns no warnings", async () => {
      mockedSavePath.mockResolvedValue("/Users/me/clip.mp4");
      mockedProbe.mockResolvedValue({ warnings: [] });

      await persistMediaFiles({
        contentType: "file",
        mode: "create",
        selectedFile: null,
        filePath: "",
        tauriFilePath: "/Users/me/clip.mp4",
      });

      expect(mockedProbe).toHaveBeenCalled();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("swallows probe failures without blocking the save", async () => {
      mockedSavePath.mockResolvedValue("/Users/me/clip.mp4");
      mockedProbe.mockRejectedValue(new Error("ipc down"));

      const result = await persistMediaFiles({
        contentType: "file",
        mode: "create",
        selectedFile: null,
        filePath: "",
        tauriFilePath: "/Users/me/clip.mp4",
      });

      expect(result).toEqual({ filePath: "/Users/me/clip.mp4" });
      expect(mockEnqueue).not.toHaveBeenCalled();
    });
  });
});
