import { beforeEach, describe, expect, it, vi } from "vitest";
import { convertFileSrc } from "@tauri-apps/api/core";
import { clearImageSrcCache, resolveImageSrc } from "../utils/imageSrc";

const mockIsTauriEnvironment = vi.hoisted(() => vi.fn(() => true));

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: vi.fn() }));
vi.mock("../utils/tauriEnvironment", () => ({ checkTauriInternals: mockIsTauriEnvironment }));

const convertFileSrcMock = vi.mocked(convertFileSrc);

describe("resolveImageSrc", () => {
  beforeEach(() => {
    clearImageSrcCache();
    convertFileSrcMock.mockReset();
    convertFileSrcMock.mockImplementation(
      (path: string, protocol: string = "asset") => `${protocol}://localhost/${encodeURIComponent(path)}`,
    );
    mockIsTauriEnvironment.mockReturnValue(true);
  });

  it("returns original value for pre-resolved URL schemes", () => {
    const dataUrl = "data:image/png;base64,abc";
    expect(resolveImageSrc(dataUrl)).toBe(dataUrl);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("caches converted local file paths to keep src stable across re-renders", () => {
    let callCount = 0;
    convertFileSrcMock.mockImplementation((path: string, protocol: string = "asset") => {
      callCount += 1;
      return `${protocol}://localhost/${encodeURIComponent(path)}?v=${callCount}`;
    });

    const path = "C:\\Users\\Steven\\AppData\\Roaming\\press-insert\\content_images\\a.png";
    const first = resolveImageSrc(path);
    const second = resolveImageSrc(path);

    expect(first).toBe(second);
    expect(convertFileSrcMock).toHaveBeenCalledTimes(1);
  });

  it("returns empty string as-is", () => {
    expect(resolveImageSrc("")).toBe("");
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns https URL as-is without conversion", () => {
    const url = "https://example.com/image.png";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns http URL as-is without conversion", () => {
    const url = "http://localhost:3000/img.png";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns blob URL as-is without conversion", () => {
    const url = "blob:https://example.com/abc-123";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns asset URL as-is without conversion", () => {
    const url = "asset://localhost/abc123";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns pi-media URL as-is without conversion", () => {
    const url = "pi-media://localhost/%2FUsers%2Fthreeaa%2FPictures%2Frosie.jpg";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns tauri URL as-is without conversion", () => {
    const url = "tauri://localhost/resource";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns file URL as-is without conversion", () => {
    const url = "file:///Users/test/img.png";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns data:video URL as-is without conversion", () => {
    const url = "data:video/mp4;base64,abc";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns data:audio URL as-is without conversion", () => {
    const url = "data:audio/mp3;base64,abc";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("converts Unix absolute path via convertFileSrc with pi-media protocol", () => {
    const path = "/home/user/images/photo.png";
    expect(resolveImageSrc(path)).toBe(`pi-media://localhost/${encodeURIComponent(path)}`);
    expect(convertFileSrcMock).toHaveBeenCalledWith(path, "pi-media");
  });

  it("converts Windows UNC path via convertFileSrc with pi-media protocol", () => {
    const path = "\\\\server\\share\\photo.png";
    expect(resolveImageSrc(path)).toBe(`pi-media://localhost/${encodeURIComponent(path)}`);
    expect(convertFileSrcMock).toHaveBeenCalledWith(path, "pi-media");
  });

  it("returns relative path as-is without conversion", () => {
    const path = "images/photo.png";
    expect(resolveImageSrc(path)).toBe(path);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it("returns original path when convertFileSrc throws an error", () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    convertFileSrcMock.mockImplementation(() => {
      throw new Error("Conversion failed");
    });

    const path = "C:\\Users\\test\\img.png";
    expect(resolveImageSrc(path)).toBe(path);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to convert local image path to webview URL:",
      expect.any(Error),
    );

    consoleErrorSpy.mockRestore();
  });

  it("returns original path when convertFileSrc is not a function", () => {
    const original = convertFileSrcMock.getMockImplementation();
    convertFileSrcMock.mockImplementation(() => {
      throw new TypeError("convertFileSrc is not a function");
    });

    const path = "C:\\Users\\test\\img.png";
    expect(resolveImageSrc(path)).toBe(path);
  });

  it("caches different paths independently", () => {
    const path1 = "C:\\images\\a.png";
    const path2 = "C:\\images\\b.png";
    resolveImageSrc(path1);
    resolveImageSrc(path2);

    expect(convertFileSrcMock).toHaveBeenCalledTimes(2);
    expect(convertFileSrcMock).toHaveBeenCalledWith(path1, "pi-media");
    expect(convertFileSrcMock).toHaveBeenCalledWith(path2, "pi-media");
  });

  it("re-converts after cache is cleared", () => {
    const path = "C:\\images\\a.png";
    resolveImageSrc(path);
    expect(convertFileSrcMock).toHaveBeenCalledTimes(1);

    clearImageSrcCache();
    resolveImageSrc(path);
    expect(convertFileSrcMock).toHaveBeenCalledTimes(2);
  });

  it("returns data:text/plain URL as-is since it does not match the image/video/audio pattern", () => {
    const url = "data:text/plain;base64,abc";
    expect(resolveImageSrc(url)).toBe(url);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });
});
