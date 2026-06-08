import { renderHook, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useContentFormMediaState } from "../components/modals/shared/useContentFormMediaState";

function makeFile(name: string, size = 1024, type = "application/octet-stream") {
  const file = new File(["x".repeat(size)], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("useContentFormMediaState", () => {
  it("returns empty state on initial render", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    expect(result.current.filePath).toBe("");
    expect(result.current.filePreviewUrl).toBe("");
    expect(result.current.selectedFile).toBeNull();
    expect(result.current.fileTypeError).toBe("");
    expect(result.current.isPreviewOpen).toBe(false);
    expect(result.current.previewSrc).toBe("");
  });

  it("selectFile stores file and creates blob URL, returning null on success", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:file-1");
    const { result } = renderHook(() => useContentFormMediaState());

    const file = makeFile("document.pdf");
    let error: string | null = "unset";
    act(() => {
      error = result.current.selectFile(file);
    });

    expect(error).toBeNull();
    expect(result.current.filePath).toBe("document.pdf");
    expect(result.current.filePreviewUrl).toBe("blob:file-1");
    expect(result.current.selectedFile).toBe(file);
    expect(createObjectURL).toHaveBeenCalledWith(file);
  });

  it("selectFile clears previous file state when a new file is selected", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:file-2");
    const { result } = renderHook(() => useContentFormMediaState());

    const file1 = makeFile("first.pdf");
    act(() => {
      result.current.selectFile(file1);
    });

    const file2 = makeFile("second.pdf");
    act(() => {
      result.current.selectFile(file2);
    });

    expect(result.current.filePath).toBe("second.pdf");
    expect(result.current.filePreviewUrl).toBe("blob:file-2");
    expect(result.current.selectedFile).toBe(file2);
  });

  it("setFilePath sets path and preview URL, clearing selectedFile", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.setFilePath("/path/to/file.pdf");
    });

    expect(result.current.filePath).toBe("/path/to/file.pdf");
    expect(result.current.filePreviewUrl).toBe("/path/to/file.pdf");
    expect(result.current.selectedFile).toBeNull();
  });

  it("setSelectedFile updates selectedFile", () => {
    const { result } = renderHook(() => useContentFormMediaState());
    const file = makeFile("test.pdf");

    act(() => {
      result.current.setSelectedFile(file);
    });

    expect(result.current.selectedFile).toBe(file);
  });

  it("setSelectedFile(null) clears selectedFile", () => {
    const { result } = renderHook(() => useContentFormMediaState());
    const file = makeFile("test.pdf");

    act(() => {
      result.current.selectFile(file);
    });

    act(() => {
      result.current.setSelectedFile(null);
    });

    expect(result.current.selectedFile).toBeNull();
  });

  it("clearSelectedFile clears selectedFile", () => {
    const { result } = renderHook(() => useContentFormMediaState());
    const file = makeFile("test.pdf");

    act(() => {
      result.current.selectFile(file);
    });

    act(() => {
      result.current.clearSelectedFile();
    });

    expect(result.current.selectedFile).toBeNull();
  });

  it("setFilePreviewUrl updates filePreviewUrl", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.setFilePreviewUrl("blob:test");
    });

    expect(result.current.filePreviewUrl).toBe("blob:test");
  });

  it("openPreview opens preview dialog", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.openPreview("https://example.com/image.png");
    });

    expect(result.current.isPreviewOpen).toBe(true);
    expect(result.current.previewSrc).toBe("https://example.com/image.png");
  });

  it("closePreview closes preview dialog", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.openPreview("https://example.com/image.png");
    });

    act(() => {
      result.current.closePreview();
    });

    expect(result.current.isPreviewOpen).toBe(false);
    expect(result.current.previewSrc).toBe("");
  });

  it("setPreviewOpen controls preview dialog", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.openPreview("https://example.com/image.png");
    });

    act(() => {
      result.current.setPreviewOpen(false);
    });

    expect(result.current.isPreviewOpen).toBe(false);
  });

  it("closeAllPreviewDialogs closes preview", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.openPreview("https://example.com/image.png");
    });

    act(() => {
      result.current.closeAllPreviewDialogs();
    });

    expect(result.current.isPreviewOpen).toBe(false);
  });

  it("setFileTypeError updates fileTypeError", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.setFileTypeError("File too large");
    });

    expect(result.current.fileTypeError).toBe("File too large");
  });

  it("resetMedia resets all state to empty", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    const file = makeFile("test.pdf");
    act(() => {
      result.current.selectFile(file);
      result.current.setFileTypeError("some error");
    });

    act(() => {
      result.current.resetMedia();
    });

    expect(result.current.filePath).toBe("");
    expect(result.current.filePreviewUrl).toBe("");
    expect(result.current.selectedFile).toBeNull();
    expect(result.current.fileTypeError).toBe("");
    expect(result.current.isPreviewOpen).toBe(false);
    expect(result.current.previewSrc).toBe("");
  });

  it("clearFileInput clears the input value", () => {
    const { result } = renderHook(() => useContentFormMediaState());
    const input = document.createElement("input");
    input.value = "test.pdf";
    const ref = { current: input };

    act(() => {
      result.current.clearFileInput(ref);
    });

    expect(input.value).toBe("");
  });

  it("clearAllFileInputs clears all input values", () => {
    const { result } = renderHook(() => useContentFormMediaState());
    const input1 = document.createElement("input");
    input1.value = "a.pdf";
    const input2 = document.createElement("input");
    input2.value = "b.pdf";

    act(() => {
      result.current.clearAllFileInputs({ current: input1 }, { current: input2 });
    });

    expect(input1.value).toBe("");
    expect(input2.value).toBe("");
  });
});
