import { beforeEach, describe, expect, it, vi } from "vitest";
import { convertFileSrc } from "@tauri-apps/api/core";
import { resolveMediaSrc } from "../utils/mediaSrc";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: vi.fn() }));

const convertFileSrcMock = vi.mocked(convertFileSrc);

describe("resolveMediaSrc", () => {
  beforeEach(() => {
    convertFileSrcMock.mockReset();
    convertFileSrcMock.mockImplementation(
      (path: string, protocol: string = "asset") => `${protocol}://localhost/${encodeURIComponent(path)}`,
    );
  });

  it("returns original value for pre-resolved URL schemes", () => {
    const dataUrl = "data:image/png;base64,abc";
    expect(resolveMediaSrc(dataUrl)).toBe(dataUrl);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns empty string as-is", () => {
    expect(resolveMediaSrc("")).toBe("");
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns https URL as-is without conversion", () => {
    const url = "https://example.com/image.png";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns http URL as-is without conversion", () => {
    const url = "http://localhost:3000/img.png";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns blob URL as-is without conversion", () => {
    const url = "blob:https://example.com/abc-123";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns asset URL as-is without conversion", () => {
    const url = "asset://localhost/abc123";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns pi-media URL as-is without conversion", () => {
    const url = "pi-media://localhost/%2FUsers%2Fthreeaa%2FPictures%2Frosie.jpg";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns tauri URL as-is without conversion", () => {
    const url = "tauri://localhost/resource";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns file URL as-is without conversion", () => {
    const url = "file:///Users/test/img.png";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns data:video URL as-is without conversion", () => {
    const url = "data:video/mp4;base64,abc";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns data:audio URL as-is without conversion", () => {
    const url = "data:audio/mp3;base64,abc";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("converts Unix absolute path via convertFileSrc with pi-media protocol", () => {
    const path = "/home/user/images/photo.png";
    expect(resolveMediaSrc(path)).toBe(`pi-media://localhost/${encodeURIComponent(path)}`);
    expect(convertFileSrcMock).toHaveBeenCalledWith(path, "pi-media");
  });

  it("converts Windows drive-letter path via convertFileSrc with pi-media protocol", () => {
    const path = "C:\\Users\\test\\img.png";
    expect(resolveMediaSrc(path)).toBe(`pi-media://localhost/${encodeURIComponent(path)}`);
    expect(convertFileSrcMock).toHaveBeenCalledWith(path, "pi-media");
  });

  it("converts Windows UNC path via convertFileSrc with pi-media protocol", () => {
    const path = "\\\\server\\share\\photo.png";
    expect(resolveMediaSrc(path)).toBe(`pi-media://localhost/${encodeURIComponent(path)}`);
    expect(convertFileSrcMock).toHaveBeenCalledWith(path, "pi-media");
  });

  it("returns relative path as-is without conversion", () => {
    const path = "images/photo.png";
    expect(resolveMediaSrc(path)).toBe(path);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns original path when convertFileSrc throws an error", () => {
    convertFileSrcMock.mockImplementation(() => {
      throw new Error("Conversion failed");
    });

    const path = "C:\\Users\\test\\img.png";
    expect(resolveMediaSrc(path)).toBe(path);
  });

  it("returns original path when convertFileSrc is not a function", () => {
    convertFileSrcMock.mockImplementation(() => {
      throw new TypeError("convertFileSrc is not a function");
    });

    const path = "C:\\Users\\test\\img.png";
    expect(resolveMediaSrc(path)).toBe(path);
  });

  it("returns data:text/plain URL as-is since it does not match the image/video/audio pattern", () => {
    const url = "data:text/plain;base64,abc";
    expect(resolveMediaSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });
});
