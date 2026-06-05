import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { useContentFormMediaState } from "../components/modals/shared/useContentFormMediaState";

function makeImageFile(name: string, sizeBytes = 1024, type = "image/png"): File {
  return new File([new Uint8Array(sizeBytes)], name, { type });
}

function makeVideoFile(name: string, sizeBytes = 1024, type = "video/mp4"): File {
  return new File([new Uint8Array(sizeBytes)], name, { type });
}

function makeAudioFile(name: string, sizeBytes = 1024, type = "audio/mpeg"): File {
  return new File([new Uint8Array(sizeBytes)], name, { type });
}

describe("useContentFormMediaState", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns empty state on initial render", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    expect(result.current.imagePath).toBe("");
    expect(result.current.imagePreviewUrl).toBe("");
    expect(result.current.selectedImageFile).toBeNull();
    expect(result.current.videoPath).toBe("");
    expect(result.current.audioPath).toBe("");
    expect(result.current.fileTypeError).toBe("");
    expect(result.current.isImagePreviewOpen).toBe(false);
    expect(result.current.previewImageSrc).toBe("");
  });

  it("selectFile stores image file and creates blob URL, returning null on success", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:image-1");
    const { result } = renderHook(() => useContentFormMediaState());

    const file = makeImageFile("picture.png");
    let error: string | null = "unset";
    act(() => {
      error = result.current.selectFile("image", file);
    });

    expect(error).toBeNull();
    expect(result.current.imagePath).toBe("picture.png");
    expect(result.current.imagePreviewUrl).toBe("blob:image-1");
    expect(result.current.selectedImageFile).toBe(file);
    expect(createObjectURL).toHaveBeenCalledWith(file);
  });

  it("selectFile returns validation error and does not store the file when MIME is wrong", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:should-not-be-used");
    const { result } = renderHook(() => useContentFormMediaState());

    const file = makeImageFile("clip.mp4", 1024, "video/mp4");
    let error: string | null = null;
    act(() => {
      error = result.current.selectFile("image", file);
    });

    expect(error).toMatch(/Invalid file type/);
    expect(result.current.fileTypeError).toMatch(/Invalid file type/);
    expect(result.current.selectedImageFile).toBeNull();
    expect(result.current.imagePreviewUrl).toBe("");
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("selectFile stores audio and video files with their respective blob URLs", () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation((file) => `blob:${(file as File).name}`);
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.selectFile("video", makeVideoFile("clip.mp4"));
    });
    act(() => {
      result.current.selectFile("audio", makeAudioFile("song.mp3"));
    });

    expect(result.current.selectedVideoFile?.name).toBe("clip.mp4");
    expect(result.current.videoPreviewUrl).toBe("blob:clip.mp4");
    expect(result.current.selectedAudioFile?.name).toBe("song.mp3");
    expect(result.current.audioPreviewUrl).toBe("blob:song.mp3");
  });

  it("clearSelectedFiles clears the file reference but keeps the preview URL/path", () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:abc");
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.selectFile("image", makeImageFile("a.png"));
    });
    expect(result.current.selectedImageFile).not.toBeNull();

    act(() => {
      result.current.clearSelectedFiles();
    });

    expect(result.current.selectedImageFile).toBeNull();
    expect(result.current.imagePath).toBe("a.png");
  });

  it("setImagePath populates path and preview URL from an existing record (edit flow)", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.setImagePath("/stored/cat.png");
    });

    expect(result.current.imagePath).toBe("/stored/cat.png");
    expect(result.current.imagePreviewUrl).toBe("/stored/cat.png");
    expect(result.current.selectedImageFile).toBeNull();
  });

  it("preview dialog open/close toggles visibility and clears the dialog source on close", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.openImagePreview("blob:abc");
    });
    expect(result.current.isImagePreviewOpen).toBe(true);
    expect(result.current.previewImageSrc).toBe("blob:abc");

    act(() => {
      result.current.setImagePreviewOpen(false);
    });
    expect(result.current.isImagePreviewOpen).toBe(false);
    expect(result.current.previewImageSrc).toBe("");
  });

  it("openImagePreview ignores empty sources", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.openImagePreview("");
    });

    expect(result.current.isImagePreviewOpen).toBe(false);
  });

  it("setSelectedVideoFile updates only the video file without touching other media", () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:img");
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.selectFile("image", makeImageFile("a.png"));
    });
    const imageFile = result.current.selectedImageFile;

    act(() => {
      result.current.setSelectedVideoFile(makeVideoFile("v.mp4"));
    });

    expect(result.current.selectedVideoFile?.name).toBe("v.mp4");
    expect(result.current.selectedImageFile).toBe(imageFile);
  });

  it("closeAllPreviewDialogs closes all three kinds simultaneously", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.openImagePreview("blob:i");
      result.current.openVideoPreview("blob:v");
      result.current.openAudioPreview("blob:a");
    });
    expect(result.current.isImagePreviewOpen).toBe(true);
    expect(result.current.isVideoPreviewOpen).toBe(true);
    expect(result.current.isAudioPreviewOpen).toBe(true);

    act(() => {
      result.current.closeAllPreviewDialogs();
    });

    expect(result.current.isImagePreviewOpen).toBe(false);
    expect(result.current.isVideoPreviewOpen).toBe(false);
    expect(result.current.isAudioPreviewOpen).toBe(false);
  });

  it("resetMedia returns to empty state and revokes outstanding blob URLs", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:img");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.selectFile("image", makeImageFile("a.png"));
    });
    expect(createObjectURL).toHaveBeenCalled();

    act(() => {
      result.current.resetMedia();
    });

    expect(result.current.imagePath).toBe("");
    expect(result.current.imagePreviewUrl).toBe("");
    expect(result.current.selectedImageFile).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:img");
  });

  it("setFileTypeError surfaces a custom validation message", () => {
    const { result } = renderHook(() => useContentFormMediaState());

    act(() => {
      result.current.setFileTypeError("custom failure");
    });

    expect(result.current.fileTypeError).toBe("custom failure");
  });
});
