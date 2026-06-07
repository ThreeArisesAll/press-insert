import { asContentId } from "../types";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { buildContentInputBase, persistMediaFiles } from "../components/modals/shared/contentInputBuilder";

vi.mock("../utils/contentImage", () => ({ saveContentMediaFile: vi.fn(), replaceContentMediaFile: vi.fn() }));

import { saveContentMediaFile, replaceContentMediaFile } from "../utils/contentImage";

const mockedSave = vi.mocked(saveContentMediaFile);
const mockedReplace = vi.mocked(replaceContentMediaFile);

describe("buildContentInputBase", () => {
  it("builds input for text content type", () => {
    const result = buildContentInputBase("text", "hello world", "a note", {
      imagePath: null,
      videoPath: null,
      audioPath: null,
    });

    expect(result).toEqual({
      text_value: "hello world",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: "a note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("builds input for image content type", () => {
    const result = buildContentInputBase("image", "", "image note", {
      imagePath: "/path/to/img.png",
      videoPath: null,
      audioPath: null,
    });

    expect(result).toEqual({
      text_value: null,
      image_path: "/path/to/img.png",
      video_path: null,
      audio_path: null,
      note_text: "image note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("builds input for video content type", () => {
    const result = buildContentInputBase("video", "", "video note", {
      imagePath: null,
      videoPath: "/path/to/vid.mp4",
      audioPath: null,
    });

    expect(result).toEqual({
      text_value: null,
      image_path: null,
      video_path: "/path/to/vid.mp4",
      audio_path: null,
      note_text: "video note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("builds input for audio content type", () => {
    const result = buildContentInputBase("audio", "", "audio note", {
      imagePath: null,
      videoPath: null,
      audioPath: "/path/to/song.mp3",
    });

    expect(result).toEqual({
      text_value: null,
      image_path: null,
      video_path: null,
      audio_path: "/path/to/song.mp3",
      note_text: "audio note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("builds input for url content type with urlFields", () => {
    const result = buildContentInputBase(
      "url",
      "",
      "url note",
      { imagePath: null, videoPath: null, audioPath: null },
      { urlValue: "https://example.com", thumbnailPath: "/thumb.png" },
    );

    expect(result).toEqual({
      text_value: null,
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: "url note",
      url_value: "https://example.com",
      thumbnail_path: "/thumb.png",
    });
  });

  it("builds input for url content type without urlFields", () => {
    const result = buildContentInputBase("url", "", "url note", { imagePath: null, videoPath: null, audioPath: null });

    expect(result).toEqual({
      text_value: null,
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: "url note",
      url_value: null,
      thumbnail_path: null,
    });
  });

  it("trims note text and converts empty to null", () => {
    const result = buildContentInputBase("text", "hello", "   ", { imagePath: null, videoPath: null, audioPath: null });

    expect(result.note_text).toBeNull();
  });

  it("preserves non-empty trimmed note text", () => {
    const result = buildContentInputBase("text", "hello", "  valid note  ", {
      imagePath: null,
      videoPath: null,
      audioPath: null,
    });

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
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: null, videoPath: null, audioPath: null });
    });

    it("returns null paths for url content type", async () => {
      const result = await persistMediaFiles({
        contentType: "url",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: null, videoPath: null, audioPath: null });
    });

    it("returns null when image preview URL is missing", async () => {
      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "", video: "", audio: "" },
      });

      expect(result).toBeNull();
    });

    it("returns null when image file is missing on desktop", async () => {
      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "blob:preview", video: "", audio: "" },
      });

      expect(result).toBeNull();
    });

    it("saves image file on desktop and returns path", async () => {
      const file = new File(["data"], "img.png", { type: "image/png" });
      mockedSave.mockResolvedValue("/saved/img.png");

      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: file, video: null, audio: null },
        previewUrls: { image: "blob:preview", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: "/saved/img.png", videoPath: null, audioPath: null });
      expect(mockedSave).toHaveBeenCalledWith(file, "image");
    });

    it("returns null when save fails on desktop", async () => {
      const file = new File(["data"], "img.png", { type: "image/png" });
      mockedSave.mockRejectedValue(new Error("disk full"));

      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: file, video: null, audio: null },
        previewUrls: { image: "blob:preview", video: "", audio: "" },
      });

      expect(result).toBeNull();
    });

    it("uses preview URL for image on web", async () => {
      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: false,
        mode: "create",
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "blob:preview", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: "blob:preview", videoPath: null, audioPath: null });
    });

    it("returns null when video preview URL is missing", async () => {
      const result = await persistMediaFiles({
        contentType: "video",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "", video: "", audio: "" },
      });

      expect(result).toBeNull();
    });

    it("saves video file on desktop and returns path", async () => {
      const file = new File(["data"], "clip.mp4", { type: "video/mp4" });
      mockedSave.mockResolvedValue("/saved/clip.mp4");

      const result = await persistMediaFiles({
        contentType: "video",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: null, video: file, audio: null },
        previewUrls: { image: "", video: "blob:video", audio: "" },
      });

      expect(result).toEqual({ imagePath: null, videoPath: "/saved/clip.mp4", audioPath: null });
      expect(mockedSave).toHaveBeenCalledWith(file, "video");
    });

    it("uses file name as fallback for video on web", async () => {
      const file = new File(["data"], "clip.mp4", { type: "video/mp4" });

      const result = await persistMediaFiles({
        contentType: "video",
        isDesktopApp: false,
        mode: "create",
        selectedFiles: { image: null, video: file, audio: null },
        previewUrls: { image: "", video: "blob:video", audio: "" },
      });

      expect(result).toEqual({ imagePath: null, videoPath: "clip.mp4", audioPath: null });
    });

    it("uses media type as fallback for video on web when file has no name", async () => {
      const file = new File(["data"], "", { type: "video/mp4" });

      const result = await persistMediaFiles({
        contentType: "video",
        isDesktopApp: false,
        mode: "create",
        selectedFiles: { image: null, video: file, audio: null },
        previewUrls: { image: "", video: "blob:video", audio: "" },
      });

      expect(result).toEqual({ imagePath: null, videoPath: "video", audioPath: null });
    });

    it("saves audio file on desktop and returns path", async () => {
      const file = new File(["data"], "song.mp3", { type: "audio/mpeg" });
      mockedSave.mockResolvedValue("/saved/song.mp3");

      const result = await persistMediaFiles({
        contentType: "audio",
        isDesktopApp: true,
        mode: "create",
        selectedFiles: { image: null, video: null, audio: file },
        previewUrls: { image: "", video: "", audio: "blob:audio" },
      });

      expect(result).toEqual({ imagePath: null, videoPath: null, audioPath: "/saved/song.mp3" });
      expect(mockedSave).toHaveBeenCalledWith(file, "audio");
    });

    it("uses file name as fallback for audio on web", async () => {
      const file = new File(["data"], "song.mp3", { type: "audio/mpeg" });

      const result = await persistMediaFiles({
        contentType: "audio",
        isDesktopApp: false,
        mode: "create",
        selectedFiles: { image: null, video: null, audio: file },
        previewUrls: { image: "", video: "", audio: "blob:audio" },
      });

      expect(result).toEqual({ imagePath: null, videoPath: null, audioPath: "song.mp3" });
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
        existingPaths: { imagePath: "/img.png", videoPath: "/vid.mp4", audioPath: "/song.mp3" },
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: "/img.png", videoPath: "/vid.mp4", audioPath: "/song.mp3" });
    });

    it("returns existing paths when no new file is selected", async () => {
      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(1),
        existingPaths: { imagePath: "/old.png", videoPath: "/vid.mp4", audioPath: "/song.mp3" },
        selectedFiles: { image: null, video: null, audio: null },
        previewUrls: { image: "blob:preview", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: "/old.png", videoPath: "/vid.mp4", audioPath: "/song.mp3" });
    });

    it("replaces image file on desktop and returns updated path", async () => {
      const file = new File(["data"], "new.png", { type: "image/png" });
      mockedReplace.mockResolvedValue("/new.png");

      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { imagePath: "/old.png", videoPath: "/vid.mp4", audioPath: "/song.mp3" },
        selectedFiles: { image: file, video: null, audio: null },
        previewUrls: { image: "blob:preview", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: "/new.png", videoPath: "/vid.mp4", audioPath: "/song.mp3" });
      expect(mockedReplace).toHaveBeenCalledWith(42, file, "image");
    });

    it("uses preview URL for image on web in edit mode", async () => {
      const file = new File(["data"], "new.png", { type: "image/png" });

      const result = await persistMediaFiles({
        contentType: "image",
        isDesktopApp: false,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { imagePath: "/old.png", videoPath: "/vid.mp4", audioPath: "/song.mp3" },
        selectedFiles: { image: file, video: null, audio: null },
        previewUrls: { image: "blob:new-preview", video: "", audio: "" },
      });

      expect(result).toEqual({ imagePath: "blob:new-preview", videoPath: "/vid.mp4", audioPath: "/song.mp3" });
    });

    it("replaces video file on desktop and returns updated path", async () => {
      const file = new File(["data"], "new.mp4", { type: "video/mp4" });
      mockedReplace.mockResolvedValue("/new.mp4");

      const result = await persistMediaFiles({
        contentType: "video",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { imagePath: "/img.png", videoPath: "/old.mp4", audioPath: "/song.mp3" },
        selectedFiles: { image: null, video: file, audio: null },
        previewUrls: { image: "", video: "blob:video", audio: "" },
      });

      expect(result).toEqual({ imagePath: "/img.png", videoPath: "/new.mp4", audioPath: "/song.mp3" });
      expect(mockedReplace).toHaveBeenCalledWith(42, file, "video");
    });

    it("uses file name as fallback for video on web in edit mode", async () => {
      const file = new File(["data"], "new.mp4", { type: "video/mp4" });

      const result = await persistMediaFiles({
        contentType: "video",
        isDesktopApp: false,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { imagePath: "/img.png", videoPath: "/old.mp4", audioPath: "/song.mp3" },
        selectedFiles: { image: null, video: file, audio: null },
        previewUrls: { image: "", video: "blob:video", audio: "" },
      });

      expect(result).toEqual({ imagePath: "/img.png", videoPath: "new.mp4", audioPath: "/song.mp3" });
    });

    it("replaces audio file on desktop and returns updated path", async () => {
      const file = new File(["data"], "new.mp3", { type: "audio/mpeg" });
      mockedReplace.mockResolvedValue("/new.mp3");

      const result = await persistMediaFiles({
        contentType: "audio",
        isDesktopApp: true,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { imagePath: "/img.png", videoPath: "/vid.mp4", audioPath: "/old.mp3" },
        selectedFiles: { image: null, video: null, audio: file },
        previewUrls: { image: "", video: "", audio: "blob:audio" },
      });

      expect(result).toEqual({ imagePath: "/img.png", videoPath: "/vid.mp4", audioPath: "/new.mp3" });
      expect(mockedReplace).toHaveBeenCalledWith(42, file, "audio");
    });

    it("uses file name as fallback for audio on web in edit mode", async () => {
      const file = new File(["data"], "new.mp3", { type: "audio/mpeg" });

      const result = await persistMediaFiles({
        contentType: "audio",
        isDesktopApp: false,
        mode: "edit",
        contentId: asContentId(42),
        existingPaths: { imagePath: "/img.png", videoPath: "/vid.mp4", audioPath: "/old.mp3" },
        selectedFiles: { image: null, video: null, audio: file },
        previewUrls: { image: "", video: "", audio: "blob:audio" },
      });

      expect(result).toEqual({ imagePath: "/img.png", videoPath: "/vid.mp4", audioPath: "new.mp3" });
    });
  });
});
