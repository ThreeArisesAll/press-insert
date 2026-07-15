import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { useContentForm } from "../components/modals/shared/useContentForm";
import { MAX_TEXT_LENGTH, MAX_NOTE_LENGTH, MAX_TAGS_PER_CONTENT } from "../constants/limits";

vi.mock("@tauri-apps/api/core", async () => {
  const actual = await vi.importActual("@tauri-apps/api/core");
  return { ...actual, convertFileSrc: vi.fn((path: string) => `converted:${path}`) };
});

function makeFile(name = "doc.pdf", sizeBytes = 1024, type = "application/pdf"): File {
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

  // -- Initial state --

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
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "file" }));

      expect(result.current.textContent).toBe("");
      expect(result.current.noteText).toBe("");
      expect(result.current.tagsInput).toBe("");
      expect(result.current.urlValue).toBe("");
      expect(result.current.showTextTruncationWarning).toBe(false);
      expect(result.current.showNoteTruncationWarning).toBe(false);
      expect(result.current.showTagTruncationWarning).toBe(false);
    });

    it("has defined ref for file input", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      expect(result.current.fileInputRef).toBeDefined();
    });

    it("has media state with empty values", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

      expect(result.current.media.filePreviewUrl).toBe("");
      expect(result.current.media.filePath).toBe("");
      expect(result.current.media.selectedFile).toBeNull();
    });
  });

  // -- State setters --

  describe("state setters", () => {
    it("setTextContent updates textContent", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("hello world");
      });

      expect(result.current.textContent).toBe("hello world");
    });

    it("setNoteText updates noteText", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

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

  // -- validate() --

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
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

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
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

      act(() => {
        result.current.setTextContent("a".repeat(MAX_TEXT_LENGTH + 1));
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(true);
      expect(result.current.showTextTruncationWarning).toBe(false);
    });

    it("sets showNoteTruncationWarning and returns isValid:false when noteText exceeds MAX_TEXT_LENGTH", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setNoteText("b".repeat(MAX_NOTE_LENGTH + 1));
      });

      let validation: { parsedTags: string[]; isValid: boolean };
      act(() => {
        validation = result.current.validate();
      });
      expect(validation!.isValid).toBe(false);
      expect(result.current.showNoteTruncationWarning).toBe(true);
    });

    it("sets showTagTruncationWarning and returns isValid:false when tags have invalid format", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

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
        result.current.setNoteText("b".repeat(MAX_NOTE_LENGTH + 1));
      });

      act(() => {
        result.current.validate();
      });
      expect(result.current.showTextTruncationWarning).toBe(true);
      expect(result.current.showNoteTruncationWarning).toBe(false);
    });
  });

  // -- isSubmitDisabled --

  describe("isSubmitDisabled", () => {
    it("is true for text type when textContent is empty", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for text type when textContent has content", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("hello");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for file type in create mode when no file selected", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for file type in create mode when file is selected", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

      act(() => {
        result.current.media.selectFileFromPath("/path/to/file.pdf");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for file type in edit mode when no filePath", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "file" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for file type in edit mode when filePath is set", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "file" }));

      act(() => {
        result.current.media.setFilePath("/stored/file.pdf");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for url in create mode when urlValue is empty", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for url in create mode when urlValue is a valid https URL", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("https://example.com");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for url in edit mode when urlValue is empty", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));
      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false for url in edit mode when urlValue is a valid public https URL", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("https://example.com");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for url in edit mode when urlValue is non-URL text", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("not-a-url-but-non-empty");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true for url in edit mode when urlValue has a dangerous scheme", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("javascript:alert(1)");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true for url in edit mode when urlValue has no host", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("http://");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true for url in edit mode when urlValue points at localhost", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("http://localhost:3000/");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true for url in edit mode when urlValue points at a private IP", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("http://192.168.1.1/");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    // -- Limit-exceeded checks (button disabled in real time) --

    it("is true when textContent exceeds MAX_TEXT_LENGTH", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("a".repeat(MAX_TEXT_LENGTH + 1));
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true when noteText exceeds MAX_NOTE_LENGTH even if textContent is valid", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setNoteText("b".repeat(MAX_NOTE_LENGTH + 1));
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true when a tag exceeds MAX_TAG_LENGTH", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setTagsInput("a".repeat(1025));
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true when rapidAlias contains invalid characters", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setRapidAlias("bad alias!");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true when rapidAlias has no letter", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setRapidAlias("12345");
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is true when rapidAlias exceeds MAX_RAPID_ALIAS_LENGTH", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setRapidAlias("a".repeat(65));
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });

    it("is false when rapidAlias is valid and all other fields are valid", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "text" }));

      act(() => {
        result.current.setTextContent("valid text");
        result.current.setRapidAlias("my-alias-1");
      });

      expect(result.current.isSubmitDisabled).toBe(false);
    });

    it("is true for url when urlValue exceeds MAX_URL_LENGTH", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "url" }));

      act(() => {
        result.current.setUrlValue("https://example.com/" + "a".repeat(8192));
      });

      expect(result.current.isSubmitDisabled).toBe(true);
    });
  });

  // -- resetForm() --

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
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:file");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

      act(() => {
        result.current.media.selectFile(makeFile());
      });
      expect(result.current.media.filePreviewUrl).toBe("blob:file");

      act(() => {
        result.current.resetForm();
      });

      expect(result.current.media.filePreviewUrl).toBe("");
      expect(result.current.media.selectedFile).toBeNull();
    });

    it("clears file inputs in create mode", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

      const clearAllSpy = vi.spyOn(result.current.media, "clearAllFileInputs");

      act(() => {
        result.current.resetForm();
      });

      expect(clearAllSpy).toHaveBeenCalledWith(result.current.fileInputRef);
    });

    it("does not clear file inputs in edit mode", () => {
      const { result } = renderHook(() => useContentForm({ mode: "edit", contentType: "file" }));

      const clearAllSpy = vi.spyOn(result.current.media, "clearAllFileInputs");

      act(() => {
        result.current.resetForm();
      });

      expect(clearAllSpy).not.toHaveBeenCalled();
    });
  });

  // -- handleFileSelect --

  describe("handleFileSelect", () => {
    it("delegates to media.selectFile on valid file", () => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:file");
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

      const file = makeFile();
      const event = makeFileSelectEvent(file);

      act(() => {
        result.current.handleFileSelect(event as unknown as React.ChangeEvent<HTMLInputElement>);
      });

      expect(result.current.media.selectedFile).toBe(file);
      expect(result.current.media.filePreviewUrl).toBe("blob:file");
    });

    it("does nothing when no file is selected (empty file list)", () => {
      const { result } = renderHook(() => useContentForm({ mode: "create", contentType: "file" }));

      const event = makeEmptyFileSelectEvent();

      act(() => {
        result.current.handleFileSelect(event as unknown as React.ChangeEvent<HTMLInputElement>);
      });

      expect(result.current.media.selectedFile).toBeNull();
    });
  });
});
