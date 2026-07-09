import { describe, expect, it, beforeEach } from "vitest";
import { formatFileSize, getFileExtension, getPreviewCategory } from "../utils/filePreview";
import { initVideoExtensions } from "../utils/videoCompatibility";

beforeEach(() => {
  initVideoExtensions({
    canonical: ["mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv"],
    playable: ["mp4", "mov", "m4v"],
  });
});

describe("getFileExtension", () => {
  it("returns lowercase extension after the last dot", () => {
    expect(getFileExtension("a/b/C.PNG")).toBe("png");
    expect(getFileExtension("archive.tar.gz")).toBe("gz");
  });

  it("returns empty string when there is no dot", () => {
    expect(getFileExtension("Makefile")).toBe("");
  });
});

describe("getPreviewCategory", () => {
  it("prefers mime type over extension", () => {
    // ponytail: mime wins so mislabeled extensions still route correctly
    expect(getPreviewCategory("foo.txt", "image/png")).toBe("image");
  });

  it("falls back to extension when no mime type", () => {
    expect(getPreviewCategory("clip.MP4")).toBe("video");
    expect(getPreviewCategory("track.flac")).toBe("audio");
    expect(getPreviewCategory("photo.jpeg")).toBe("image");
  });

  it("returns generic for unknown types", () => {
    expect(getPreviewCategory("notes.txt", "text/plain")).toBe("generic");
    expect(getPreviewCategory("noext")).toBe("generic");
  });
});

describe("formatFileSize", () => {
  it("formats across unit boundaries", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(1023)).toBe("1023 B");
    expect(formatFileSize(1024)).toBe("1.0 KB");
    expect(formatFileSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatFileSize(1024 * 1024 * 1024)).toBe("1.0 GB");
  });

  it("keeps one decimal place", () => {
    expect(formatFileSize(1536)).toBe("1.5 KB");
  });
});
