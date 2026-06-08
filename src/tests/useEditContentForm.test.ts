import { asContentId, asLibraryId } from "../types";
import { describe, expect, it } from "vitest";
import { buildFormState, buildUpdateInput, MAX_RAPID_ID } from "../components/modals/shared/useEditContentForm";
import { createContent } from "./helpers/contentFactory";

describe("buildFormState", () => {
  it("builds form state for text content", () => {
    const content = createContent({
      id: asContentId(1),
      content_type: "text",
      text_value: "hello",
      note_text: "a note",
      tags: ["tag1", "tag2"],
    });
    const state = buildFormState(content);
    expect(state.textContent).toBe("hello");
    expect(state.noteText).toBe("a note");
    expect(state.tagsInput).toBe("tag1, tag2");
    expect(state.rapidIdInput).toBe("1");
    expect(state.filePath).toBe("");
    expect(state.urlValue).toBe("");
    expect(state.thumbnailPath).toBe("");
  });

  it("builds form state for file content", () => {
    const content = createContent({
      id: asContentId(2),
      content_type: "file",
      file_path: "/img/photo.png",
      note_text: "photo note",
    });
    const state = buildFormState(content);
    expect(state.filePath).toBe("/img/photo.png");
    expect(state.filePreviewUrl).toBe("/img/photo.png");
    expect(state.noteText).toBe("photo note");
    expect(state.textContent).toBe("");
  });

  it("builds form state for url content", () => {
    const content = createContent({
      id: asContentId(5),
      content_type: "url",
      url_value: "https://example.com",
      thumbnail_path: "/thumb/example.jpg",
    });
    const state = buildFormState(content);
    expect(state.urlValue).toBe("https://example.com");
    expect(state.thumbnailPath).toBe("/thumb/example.jpg");
    expect(state.noteText).toBe("");
    expect(state.textContent).toBe("");
  });
});

describe("buildUpdateInput", () => {
  it("builds update input for text content", () => {
    const content = createContent({ content_type: "text" });
    const input = buildUpdateInput(content, asContentId(1), "new text", "new note", { filePath: "" });
    expect(input.id).toBe(1);
    expect(input.text_value).toBe("new text");
    expect(input.note_text).toBe("new note");
    expect(input.file_path).toBeNull();
  });

  it("builds update input for file content", () => {
    const content = createContent({ content_type: "file" });
    const input = buildUpdateInput(content, asContentId(1), "", "file note", { filePath: "/path/to/file.pdf" });
    expect(input.id).toBe(1);
    expect(input.file_path).toBe("/path/to/file.pdf");
    expect(input.note_text).toBe("file note");
  });

  it("builds update input for url content", () => {
    const content = createContent({ content_type: "url" });
    const input = buildUpdateInput(
      content,
      asContentId(1),
      "",
      "url note",
      { filePath: "" },
      { urlValue: "https://example.com", thumbnailPath: "/thumb.jpg" },
    );
    expect(input.id).toBe(1);
    expect(input.url_value).toBe("https://example.com");
    expect(input.thumbnail_path).toBe("/thumb.jpg");
    expect(input.note_text).toBe("url note");
  });
});

describe("MAX_RAPID_ID", () => {
  it("is Number.MAX_SAFE_INTEGER", () => {
    expect(MAX_RAPID_ID).toBe(9007199254740991);
  });
});
