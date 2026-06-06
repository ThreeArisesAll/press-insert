import { beforeEach, describe, expect, it } from "vitest";
import { useContentDataStore } from "../store/useContentDataStore";
import type { Content } from "../types";

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Content",
    image_path: overrides?.image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

beforeEach(() => {
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
});

// ---------------------------------------------------------------------------
// setContents — auto-resolves selectedContentId
// ---------------------------------------------------------------------------
describe("useContentDataStore — setContents", () => {
  it("sets contents and keeps selectedContentId if valid", () => {
    const c1 = createContent({ id: 1 });
    const c2 = createContent({ id: 2 });
    useContentDataStore.getState().setSelectedContentId(1);
    useContentDataStore.getState().setContents([c1, c2]);

    expect(useContentDataStore.getState().contents).toEqual([c1, c2]);
    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("nulls selectedContentId when it no longer exists in contents", () => {
    const c1 = createContent({ id: 1 });
    useContentDataStore.getState().setContents([c1]);
    useContentDataStore.getState().setSelectedContentId(1);

    const c2 = createContent({ id: 2 });
    useContentDataStore.getState().setContents([c2]);

    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("keeps selectedContentId as null when it was already null", () => {
    const c1 = createContent({ id: 1 });
    useContentDataStore.getState().setContents([c1]);

    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// createContent
// ---------------------------------------------------------------------------
describe("useContentDataStore — createContent", () => {
  it("appends content to list", () => {
    const c1 = createContent({ id: 1 });
    const c2 = createContent({ id: 2 });

    useContentDataStore.getState().createContent(c1);
    useContentDataStore.getState().createContent(c2);

    expect(useContentDataStore.getState().contents).toEqual([c1, c2]);
  });
});

// ---------------------------------------------------------------------------
// updateContent — auto-timestamp
// ---------------------------------------------------------------------------
describe("useContentDataStore — updateContent", () => {
  it("updates content fields and auto-sets updated_at", () => {
    const beforeUpdate = Date.now() - 1000;
    const c = createContent({ id: 1, text_value: "Old", updated_at: beforeUpdate });
    useContentDataStore.getState().setContents([c]);

    useContentDataStore.getState().updateContent(1, { text_value: "New" });

    const updated = useContentDataStore.getState().contents[0];
    expect(updated.text_value).toBe("New");
    expect(updated.updated_at).toBeGreaterThanOrEqual(beforeUpdate);
  });

  it("does not modify other contents", () => {
    const c1 = createContent({ id: 1, text_value: "First" });
    const c2 = createContent({ id: 2, text_value: "Second" });
    useContentDataStore.getState().setContents([c1, c2]);

    useContentDataStore.getState().updateContent(1, { text_value: "Updated" });

    expect(useContentDataStore.getState().contents[1].text_value).toBe("Second");
  });
});

// ---------------------------------------------------------------------------
// deleteContent — conditional selectedContentId clear
// ---------------------------------------------------------------------------
describe("useContentDataStore — deleteContent", () => {
  it("removes content from list", () => {
    const c1 = createContent({ id: 1 });
    const c2 = createContent({ id: 2 });
    useContentDataStore.getState().setContents([c1, c2]);

    useContentDataStore.getState().deleteContent(1);

    expect(useContentDataStore.getState().contents).toEqual([c2]);
  });

  it("clears selectedContentId when deleted content was selected", () => {
    const c1 = createContent({ id: 1 });
    const c2 = createContent({ id: 2 });
    useContentDataStore.getState().setContents([c1, c2]);
    useContentDataStore.getState().setSelectedContentId(1);

    useContentDataStore.getState().deleteContent(1);

    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("keeps selectedContentId when a different content is deleted", () => {
    const c1 = createContent({ id: 1 });
    const c2 = createContent({ id: 2 });
    useContentDataStore.getState().setContents([c1, c2]);
    useContentDataStore.getState().setSelectedContentId(1);

    useContentDataStore.getState().deleteContent(2);

    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// removeContentsByLibrary
// ---------------------------------------------------------------------------
describe("useContentDataStore — removeContentsByLibrary", () => {
  it("removes all contents from the specified library", () => {
    const c1 = createContent({ id: 1, library_id: 10 });
    const c2 = createContent({ id: 2, library_id: 20 });
    const c3 = createContent({ id: 3, library_id: 10 });
    useContentDataStore.getState().setContents([c1, c2, c3]);

    useContentDataStore.getState().removeContentsByLibrary(10);

    expect(useContentDataStore.getState().contents).toEqual([c2]);
  });

  it("does nothing when no contents match the library", () => {
    const c1 = createContent({ id: 1, library_id: 10 });
    useContentDataStore.getState().setContents([c1]);

    useContentDataStore.getState().removeContentsByLibrary(999);

    expect(useContentDataStore.getState().contents).toEqual([c1]);
  });
});

// ---------------------------------------------------------------------------
// focusContentId
// ---------------------------------------------------------------------------
describe("useContentDataStore — focusContentId", () => {
  it("sets and clears focus content ID", () => {
    useContentDataStore.getState().setFocusContentId(42);
    expect(useContentDataStore.getState().focusContentId).toBe(42);
    useContentDataStore.getState().setFocusContentId(null);
    expect(useContentDataStore.getState().focusContentId).toBeNull();
  });
});
