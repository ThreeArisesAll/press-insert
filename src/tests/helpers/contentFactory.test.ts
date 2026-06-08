import { describe, expect, it } from "vitest";
import { createContent, createLibrary } from "./contentFactory";

describe("createContent", () => {
  it("returns a Content with all default values", () => {
    const content = createContent();

    expect(content.id).toBe(1);
    expect(content.rapid_id).toBe(1);
    expect(content.library_id).toBe(1);
    expect(content.content_type).toBe("text");
    expect(content.text_value).toBe("example");
    expect(content.image_path).toBeNull();
    expect(content.video_path).toBeNull();
    expect(content.audio_path).toBeNull();
    expect(content.url_value).toBeNull();
    expect(content.thumbnail_path).toBeNull();
    expect(content.note_text).toBeNull();
    expect(content.tags).toEqual([]);
    expect(content.is_starred).toBe(false);
    expect(content.position).toBe(0);
    expect(content.created_at).toBe(1);
    expect(content.updated_at).toBe(1);
  });

  it("overrides specified fields", () => {
    const content = createContent({
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      id: 42,
      content_type: "image",
      text_value: "custom text",
      image_path: "/tmp/img.png",
      is_starred: true,
      tags: ["tag1", "tag2"],
    });

    expect(content.id).toBe(42);
    expect(content.content_type).toBe("image");
    expect(content.text_value).toBe("custom text");
    expect(content.image_path).toBe("/tmp/img.png");
    expect(content.is_starred).toBe(true);
    expect(content.tags).toEqual(["tag1", "tag2"]);
    // Non-overridden fields keep defaults
    expect(content.library_id).toBe(1);
    expect(content.position).toBe(0);
  });

  it("falls back rapid_id to id when rapid_id is not provided", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const content = createContent({ id: 99 });

    expect(content.id).toBe(99);
    expect(content.rapid_id).toBe(99);
  });

  it("prefers explicit rapid_id over id fallback", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const content = createContent({ id: 10, rapid_id: 5 });

    expect(content.id).toBe(10);
    expect(content.rapid_id).toBe(5);
  });

  it("does not allow null overrides for fields with non-null defaults due to ?? semantics", () => {
    // null ?? "example" returns "example", so null overrides are ignored.
    // Tests needing explicit null values should use spread: { ...createContent(), text_value: null }
    const content = createContent({ text_value: null });

    expect(content.text_value).toBe("example");
  });
});

describe("createLibrary", () => {
  it("returns a Library with all default values", () => {
    const library = createLibrary();

    expect(library.id).toBe(1);
    expect(library.name).toBe("Library");
    expect(library.library_type).toBe("custom");
    expect(library.position).toBe(0);
    expect(library.created_at).toBe(1);
    expect(library.updated_at).toBe(1);
  });

  it("overrides specified fields", () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const library = createLibrary({ id: 5, name: "Clipboard History", library_type: "clipboard", position: 3 });

    expect(library.id).toBe(5);
    expect(library.name).toBe("Clipboard History");
    expect(library.library_type).toBe("clipboard");
    expect(library.position).toBe(3);
    // Non-overridden fields keep defaults
    expect(library.created_at).toBe(1);
  });
});
