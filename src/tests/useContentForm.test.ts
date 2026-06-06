import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { useContentForm } from "../components/modals/shared/useContentForm";
import { MAX_TEXT_LENGTH, MAX_TAGS_PER_CONTENT } from "../constants/limits";

function makeImageFile(name = "pic.png", sizeBytes = 1024, type = "image/png"): File {
  return new File([new Uint8Array(sizeBytes)], name, { type });
}

function makeVideoFile(name = "clip.mp4", sizeBytes = 1024, type = "video/mp4"): File {
  return new File([new Uint8Array(sizeBytes)], name, { type });
}

function makeAudioFile(name = "song.mp3", sizeBytes = 1024, type = "audio/mpeg"): File {
  return new File([new Uint8Array(sizeBytes)], name, { type });
}

function makeFileSelectEvent(file: File): { target: { files: FileList; value: string } } {
  const dt = new DataTransfer();
  dt.items.add(file);
  return { target: { files: dt.files, value: "" } } as unknown as { target: { files: FileList; value: string } };
}

function makeEmptyFileSelectEvent(): { target: { files: FileList; value: string } } {
  const dt = new DataTransfer();
  return { target: { files: dt.files, value: "" } } as unknown as { target: { files: FileList; value: string } };
}

describe("useContentForm", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // ── Initial state ──────────────────────────────────────────────────

  describe("initial state", () => {
    it("has empty text fields and no truncation warnings in create mode", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      expect(result.current.textContent).toBe("");
      expect(result.current.noteText).toBe("");
      expect(result.current.tagsInput).toBe("");
      expect(result.current.urlValue).toBe("");
      expect(result.current.showTextTruncationWarning).toBe(false);
      expect(result.current.showNoteTruncationWarning).toBe(false);
      expect(result.current.showTagTruncationWarning).toBe(false);
    });

    it("has empty text fields and no truncation warnings in edit mode", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "image" }));

      expect(result.current.textContent).toBe("");
      expect(result.current.noteText).toBe("");
      expect(result.current.tagsInput).toBe("");
      expect(result.current.urlValue).toBe("");
      expect(result.current.showTextTruncationWarning).toBe(false);
      expect(result.current.showNoteTruncationWarning).toBe(false);
      expect(result.current.showTagTruncationWarning).toBe(false);
    });

    it("has defined refs for file, video, and audio inputs", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      expect(result.current.fileInputRef).toBeDefined();
      expect(result.current.videoInputRef).toBeDefined();
      expect(result.current.audioInputRef).toBeDefined();
    });

    it("has media state with empty values", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      expect(result.current.media.imagePreviewUrl).toBe("");
      expect(result.current.media.videoPath).toBe("");
      expect(result.current.media.audioPath).toBe("");
      expect(result.current.media.selectedVideoFile).toBeNull();
      expect(result.current.media.selectedAudioFile).toBeNull();
    });
  });

  // ── State setters ──────────────────────────────────────────────────

  describe("state setters", () => {
    it("setTextContent updates textContent", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("hello world");
      });

      expect(result.current.textContent).toBe("hello world");
    });

    it("setNoteText updates noteText", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      act(() => {
        result.current.setNoteText("a note");
      });

      expect(result.current.noteText).toBe("a note");
    });

    it("setTagsInput updates tagsInput", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTagsInput("tag1, tag2");
      });

      expect(result.current.tagsInput).toBe("tag1, tag2");
    });

    it("setUrlValue updates urlValue", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("https://example.com");
      });

      expect(result.current.urlValue).toBe("https://example.com");
    });
  });

  // ── validate() ─────────────────────────────────────────────────────

  describe("validate()", () => {
    it("returns isValid:true with parsed tags when all fields are valid", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("some text");
        result.current.setTagsInput("tag1, tag2");
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(true);
      expect(validation!.parsedTags).toEqual(["tag1", "tag2"]);
    });

    it("returns isValid:true when contentType is not text and textContent is empty", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(true);
    });

    it("sets showTextTruncationWarning and returns isValid:false when text content exceeds MAX_TEXT_LENGTH", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("a".repeat(MAX_TEXT_LENGTH + 1));
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(false);
      expect(result.current.showTextTruncationWarning).toBe(true);
    });

    it("does not set showTextTruncationWarning when contentType is not text even if content exceeds limit", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      act(() => {
        result.current.setTextContent("a".repeat(MAX_TEXT_LENGTH + 1));
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      // contentType is "image" so the text length check is skipped;
      // noteText is empty and tags are empty, so validation passes
      expect(validation!.isValid).toBe(true);
      expect(result.current.showTextTruncationWarning).toBe(false);
    });

    it("sets showNoteTruncationWarning and returns isValid:false when noteText exceeds MAX_TEXT_LENGTH", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setNoteText("b".repeat(MAX_TEXT_LENGTH + 1));
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(false);
      expect(result.current.showNoteTruncationWarning).toBe(true);
    });

    it("passes validation when tags are capped by parseTagsInput at MAX_TAGS_PER_CONTENT", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      // parseTagsInput caps output at MAX_TAGS_PER_CONTENT, so providing more
      // valid tags does not trigger the tag truncation warning.
      const manyTags = Array.from({ length: MAX_TAGS_PER_CONTENT + 5 }, (_, i) => `tag${i}`).join(", ");
      act(() => {
        result.current.setTextContent("valid text");
        result.current.setTagsInput(manyTags);
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(true);
      expect(result.current.showTagTruncationWarning).toBe(false);
      // parseTagsInput caps the output at MAX_TAGS_PER_CONTENT
      expect(validation!.parsedTags.length).toBe(MAX_TAGS_PER_CONTENT);
    });

    it("sets showTagTruncationWarning and returns isValid:false when tags have invalid format", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      // A tag exceeding MAX_TAG_LENGTH (1024) is considered invalid by parseTagsInput
      const longTag = "a".repeat(1025);
      act(() => {
        result.current.setTextContent("valid text");
        result.current.setTagsInput(longTag);
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(false);
      expect(result.current.showTagTruncationWarning).toBe(true);
    });

    it("stops at the first validation failure (text truncation before note truncation)", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("a".repeat(MAX_TEXT_LENGTH + 1));
        result.current.setNoteText("b".repeat(MAX_TEXT_LENGTH + 1));
      });

      act(() => {
        result.current.validate();
      });
      expect(result.current.showTextTruncationWarning).toBe(true);
      // Note truncation should NOT be set because validate returns early
      expect(result.current.showNoteTruncationWarning).toBe(false);
    });

    it("stops at note truncation before tag truncation", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      const tooManyTags = Array.from({ length: MAX_TAGS_PER_CONTENT + 1 }, (_, i) => `tag${i}`).join(", ");
      act(() => {
        result.current.setTextContent("valid text");
        result.current.setNoteText("b".repeat(MAX_TEXT_LENGTH + 1));
        result.current.setTagsInput(tooManyTags);
      });

      act(() => {
        result.current.validate();
      });
      expect(result.current.showNoteTruncationWarning).toBe(true);
      expect(result.current.showTagTruncationWarning).toBe(false);
    });

    it("returns parsedTags even when validation fails", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("a".repeat(MAX_TEXT_LENGTH + 1));
        result.current.setTagsInput("alpha, beta");
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(false);
      expect(validation!.parsedTags).toEqual(["alpha", "beta"]);
    });
  });

  // ── isSubmitDisabled ───────────────────────────────────────────────

  describe("isSubmitDisabled", () => {
    it("is true for text type when textContent is empty", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true for text type when textContent is only whitespace", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("   ");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for text type when textContent has content", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("hello");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for image type when no image preview URL", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for image type when image preview URL is set", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      act(() => {
        result.current.media.setImagePreviewUrl("blob:some-image");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for video in create mode when no selectedVideoFile", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "video" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for video in create mode when selectedVideoFile is set", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "video" }));

      act(() => {
        result.current.media.setSelectedVideoFile(makeVideoFile());
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for video in edit mode when no videoPath", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "video" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for video in edit mode when videoPath is set", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "video" }));

      act(() => {
        result.current.media.setVideoPath("/stored/video.mp4");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for audio in create mode when no selectedAudioFile", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "audio" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for audio in create mode when selectedAudioFile is set", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "audio" }));

      act(() => {
        result.current.media.setSelectedAudioFile(makeAudioFile());
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for audio in edit mode when no audioPath", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "audio" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for audio in edit mode when audioPath is set", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "audio" }));

      act(() => {
        result.current.media.setAudioPath("/stored/audio.mp3");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for url in create mode when urlValue is empty", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true for url in create mode when urlValue is not a valid URL", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("not-a-url");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for url in create mode when urlValue is a valid https URL", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("https://example.com");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is false for url in create mode when urlValue is a valid http URL", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("http://example.com");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for url in create mode when URL has non-http/https protocol", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("ftp://example.com");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true for url in edit mode when urlValue is empty", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for url in edit mode when urlValue is non-empty (no URL format check)", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("not-a-url-but-non-empty");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });
  });

  // ── resetForm() ────────────────────────────────────────────────────

  describe("resetForm()", () => {
    it("resets all text fields and urlValue", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("some text");
        result.current.setNoteText("a note");
        result.current.setTagsInput("tag1, tag2");
        result.current.setUrlValue("https://example.com");
      });

      act(() => {
        result.current.resetForm();
      });

      expect(result.current.textContent).toBe("");
      expect(result.current.noteText).toBe("");
      expect(result.current.tagsInput).toBe("");
      expect(result.current.urlValue).toBe("");
    });

    it("resets all truncation warnings", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("a".repeat(MAX_TEXT_LENGTH + 1));
      });
      act(() => {
        result.current.validate();
      });
      expect(result.current.showTextTruncationWarning).toBe(true);

      act(() => {
        result.current.resetForm();
      });

      expect(result.current.showTextTruncationWarning).toBe(false);
      expect(result.current.showNoteTruncationWarning).toBe(false);
      expect(result.current.showTagTruncationWarning).toBe(false);
    });

    it("resets media state", () => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:img");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      act(() => {
        result.current.media.selectFile("image", makeImageFile());
      });
      expect(result.current.media.imagePreviewUrl).toBe("blob:img");

      act(() => {
        result.current.resetForm();
      });

      expect(result.current.media.imagePreviewUrl).toBe("");
      expect(result.current.media.selectedImageFile).toBeNull();
    });

    it("clears file inputs in create mode", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      const clearAllSpy = vi.spyOn(result.current.media, "clearAllFileInputs");

      act(() => {
        result.current.resetForm();
      });

      expect(clearAllSpy).toHaveBeenCalledWith(
        result.current.fileInputRef,
        result.current.videoInputRef,
        result.current.audioInputRef,
      );
    });

    it("does not clear file inputs in edit mode", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "image" }));

      const clearAllSpy = vi.spyOn(result.current.media, "clearAllFileInputs");

      act(() => {
        result.current.resetForm();
      });

      expect(clearAllSpy).not.toHaveBeenCalled();
    });
  });

  // ── handleFileSelect ───────────────────────────────────────────────

  describe("handleImageFileSelect", () => {
    it("delegates to media.selectFile with kind=image on valid file", () => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:img");
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      const file = makeImageFile();
      const event = makeFileSelectEvent(file);

      act(() => {
        result.current.handleImageFileSelect(event as unknown as React.ChangeEvent<HTMLInputElement>);
      });

      expect(result.current.media.selectedImageFile).toBe(file);
      expect(result.current.media.imagePreviewUrl).toBe("blob:img");
    });

    it("does nothing when no file is selected (empty file list)", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      const event = makeEmptyFileSelectEvent();

      act(() => {
        result.current.handleImageFileSelect(event as unknown as React.ChangeEvent<HTMLInputElement>);
      });

      expect(result.current.media.selectedImageFile).toBeNull();
    });

    it("clears input value when selectFile returns an error", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "image" }));

      const file = makeVideoFile("bad.mp4", 1024, "video/mp4"); // wrong type for image
      const event = makeFileSelectEvent(file);
      const target = event.target as { files: FileList; value: string };
      target.value = "some-value";

      act(() => {
        result.current.handleImageFileSelect(event as unknown as React.ChangeEvent<HTMLInputElement>);
      });

      expect(result.current.media.selectedImageFile).toBeNull();
      expect(target.value).toBe("");
    });
  });

  describe("handleVideoFileSelect", () => {
    it("delegates to media.selectFile with kind=video on valid file", () => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:video");
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "video" }));

      const file = makeVideoFile();
      const event = makeFileSelectEvent(file);

      act(() => {
        result.current.handleVideoFileSelect(event as unknown as React.ChangeEvent<HTMLInputElement>);
      });

      expect(result.current.media.selectedVideoFile).toBe(file);
      expect(result.current.media.videoPreviewUrl).toBe("blob:video");
    });
  });

  describe("handleAudioFileSelect", () => {
    it("delegates to media.selectFile with kind=audio on valid file", () => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:audio");
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "audio" }));

      const file = makeAudioFile();
      const event = makeFileSelectEvent(file);

      act(() => {
        result.current.handleAudioFileSelect(event as unknown as React.ChangeEvent<HTMLInputElement>);
      });

      expect(result.current.media.selectedAudioFile).toBe(file);
      expect(result.current.media.audioPreviewUrl).toBe("blob:audio");
    });
  });
});
