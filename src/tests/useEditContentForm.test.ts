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
    expect(state.imagePath).toBe("");
    expect(state.urlValue).toBe("");
    expect(state.thumbnailPath).toBe("");
  });

  it("builds form state for image content", () => {
    const content = createContent({
      id: asContentId(2),
      content_type: "image",
      image_path: "/img/photo.png",
      note_text: "photo note",
    });
    const state = buildFormState(content);
    expect(state.imagePath).toBe("/img/photo.png");
    expect(state.imagePreviewUrl).toBe("/img/photo.png");
    expect(state.noteText).toBe("photo note");
    expect(state.textContent).toBe("");
  });

  it("builds form state for video content", () => {
    const content = createContent({ id: asContentId(3), content_type: "video", video_path: "/vid/clip.mp4" });
    const state = buildFormState(content);
    expect(state.videoPath).toBe("/vid/clip.mp4");
    expect(state.videoPreviewUrl).toBe("/vid/clip.mp4");
  });

  it("builds form state for audio content", () => {
    const content = createContent({ id: asContentId(4), content_type: "audio", audio_path: "/aud/song.mp3" });
    const state = buildFormState(content);
    expect(state.audioPath).toBe("/aud/song.mp3");
    expect(state.audioPreviewUrl).toBe("/aud/song.mp3");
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
  });

  it("handles null text_value for text content", () => {
    const content = createContent({ id: asContentId(6), content_type: "text" });
    content.text_value = null;
    const state = buildFormState(content);
    expect(state.textContent).toBe("");
  });

  it("handles null note_text", () => {
    const content = createContent({ id: asContentId(7), content_type: "text", text_value: "hi" });
    content.note_text = null;
    const state = buildFormState(content);
    expect(state.noteText).toBe("");
  });

  it("handles null image_path for image content", () => {
    const content = createContent({ id: asContentId(8), content_type: "image", image_path: null });
    const state = buildFormState(content);
    expect(state.imagePath).toBe("");
    expect(state.imagePreviewUrl).toBe("");
  });

  it("handles empty tags", () => {
    const content = createContent({ id: asContentId(9), content_type: "text", text_value: "hi", tags: [] });
    const state = buildFormState(content);
    expect(state.tagsInput).toBe("");
  });

  it("formats tags with hash prefix correctly", () => {
    const content = createContent({ id: asContentId(10), content_type: "text", text_value: "hi", tags: ["work", "urgent"] });
    const state = buildFormState(content);
    expect(state.tagsInput).toBe("work, urgent");
  });
});

describe("buildUpdateInput", () => {
  it("builds update input for text content", () => {
    const content = createContent({ id: asContentId(1), content_type: "text" });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const input = buildUpdateInput(content, 1, "hello", "note", { imagePath: "", videoPath: "", audioPath: "" });
    expect(input.id).toBe(1);
    expect(input.text_value).toBe("hello");
    expect(input.note_text).toBe("note");
    expect(input.image_path).toBeNull();
    expect(input.video_path).toBeNull();
    expect(input.audio_path).toBeNull();
    expect(input.url_value).toBeNull();
    expect(input.thumbnail_path).toBeNull();
  });

  it("builds update input for image content", () => {
    const content = createContent({ id: asContentId(2), content_type: "image" });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const input = buildUpdateInput(content, 2, "", "img note", { imagePath: "/img.png", videoPath: "", audioPath: "" });
    expect(input.image_path).toBe("/img.png");
    expect(input.text_value).toBeNull();
    expect(input.note_text).toBe("img note");
  });

  it("builds update input for video content", () => {
    const content = createContent({ id: asContentId(3), content_type: "video" });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const input = buildUpdateInput(content, 3, "", "", { imagePath: "", videoPath: "/vid.mp4", audioPath: "" });
    expect(input.video_path).toBe("/vid.mp4");
  });

  it("builds update input for audio content", () => {
    const content = createContent({ id: asContentId(4), content_type: "audio" });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const input = buildUpdateInput(content, 4, "", "", { imagePath: "", videoPath: "", audioPath: "/aud.mp3" });
    expect(input.audio_path).toBe("/aud.mp3");
  });

  it("builds update input for url content with urlFields", () => {
    const content = createContent({ id: asContentId(5), content_type: "url" });
    const input = buildUpdateInput(
      content,
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      5,
      "",
      "",
      { imagePath: "", videoPath: "", audioPath: "" },
      { urlValue: "https://example.com", thumbnailPath: "/thumb.jpg" },
    );
    expect(input.url_value).toBe("https://example.com");
    expect(input.thumbnail_path).toBe("/thumb.jpg");
  });

  it("sets note_text to null when noteText is whitespace-only", () => {
    const content = createContent({ id: asContentId(6), content_type: "text" });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const input = buildUpdateInput(content, 6, "hello", "   ", { imagePath: "", videoPath: "", audioPath: "" });
    expect(input.note_text).toBeNull();
  });

  it("sets url_value to null when urlFields.urlValue is empty", () => {
    const content = createContent({ id: asContentId(7), content_type: "url" });
    const input = buildUpdateInput(
      content,
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      7,
      "",
      "",
      { imagePath: "", videoPath: "", audioPath: "" },
      { urlValue: "", thumbnailPath: "" },
    );
    expect(input.url_value).toBeNull();
    expect(input.thumbnail_path).toBeNull();
  });
});

describe("MAX_RAPID_ID", () => {
  it("is Number.MAX_SAFE_INTEGER", () => {
    expect(MAX_RAPID_ID).toBe(Number.MAX_SAFE_INTEGER);
    expect(MAX_RAPID_ID).toBe(9007199254740991);
  });
});
