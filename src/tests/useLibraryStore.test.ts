import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLibraryStore } from "../store/useLibraryStore";
import { createLibrary } from "./helpers/contentFactory";

beforeEach(() => {
  vi.clearAllMocks();
  useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
});

// ---------------------------------------------------------------------------
// setLibraries — re-resolves selectedLibraryId
// ---------------------------------------------------------------------------
describe("useLibraryStore — setLibraries", () => {
  it("sets libraries and keeps selectedLibraryId if valid", () => {
    const lib1 = createLibrary({ id: asLibraryId(1) });
    const lib2 = createLibrary({ id: asLibraryId(2) });
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
    useLibraryStore.getState().setLibraries([lib1, lib2]);

    expect(useLibraryStore.getState().libraries).toEqual([lib1, lib2]);
    expect(useLibraryStore.getState().selectedLibraryId).toBe(1);
  });

  it("falls back to clipboard library when selected is removed", () => {
    const clipboard = createLibrary({ id: asLibraryId(10), library_type: "clipboard" });
    const custom = createLibrary({ id: asLibraryId(20), library_type: "custom" });
    useLibraryStore.getState().setLibraries([clipboard, custom]);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(20));

    // Remove custom library, only clipboard remains
    useLibraryStore.getState().setLibraries([clipboard]);

    expect(useLibraryStore.getState().selectedLibraryId).toBe(10);
  });

  it("falls back to first library when no clipboard library exists", () => {
    const lib1 = createLibrary({ id: asLibraryId(1) });
    const lib2 = createLibrary({ id: asLibraryId(2) });
    useLibraryStore.getState().setLibraries([lib1, lib2]);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(999));

    useLibraryStore.getState().setLibraries([lib1, lib2]);

    expect(useLibraryStore.getState().selectedLibraryId).toBe(1);
  });

  it("sets selectedLibraryId to null when no libraries exist", () => {
    const lib = createLibrary({ id: asLibraryId(1) });
    useLibraryStore.getState().setLibraries([lib]);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));

    useLibraryStore.getState().setLibraries([]);

    expect(useLibraryStore.getState().selectedLibraryId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// createLibrary
// ---------------------------------------------------------------------------
describe("useLibraryStore — createLibrary", () => {
  it("appends library to list", () => {
    const lib1 = createLibrary({ id: asLibraryId(1) });
    const lib2 = createLibrary({ id: asLibraryId(2) });

    useLibraryStore.getState().createLibrary(lib1);
    useLibraryStore.getState().createLibrary(lib2);

    expect(useLibraryStore.getState().libraries).toEqual([lib1, lib2]);
  });
});

// ---------------------------------------------------------------------------
// updateLibrary — auto-timestamp
// ---------------------------------------------------------------------------
describe("useLibraryStore — updateLibrary", () => {
  it("updates library fields and auto-sets updated_at", () => {
    const beforeUpdate = Date.now() - 1000;
    const lib = createLibrary({ id: asLibraryId(1), name: "Old", updated_at: beforeUpdate });
    useLibraryStore.getState().setLibraries([lib]);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    useLibraryStore.getState().updateLibrary(1, { name: "New" });

    const updated = useLibraryStore.getState().libraries[0];
    expect(updated.name).toBe("New");
    expect(updated.updated_at).toBeGreaterThanOrEqual(beforeUpdate);
  });

  it("does not modify other libraries", () => {
    const lib1 = createLibrary({ id: asLibraryId(1), name: "Lib1" });
    const lib2 = createLibrary({ id: asLibraryId(2), name: "Lib2" });
    useLibraryStore.getState().setLibraries([lib1, lib2]);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    useLibraryStore.getState().updateLibrary(1, { name: "Updated" });

    expect(useLibraryStore.getState().libraries[1].name).toBe("Lib2");
  });
});

// ---------------------------------------------------------------------------
// deleteLibrary — re-resolves selectedLibraryId, no content cascade
// ---------------------------------------------------------------------------
describe("useLibraryStore — deleteLibrary", () => {
  it("removes library from list", () => {
    const lib1 = createLibrary({ id: asLibraryId(1) });
    const lib2 = createLibrary({ id: asLibraryId(2) });
    useLibraryStore.getState().setLibraries([lib1, lib2]);

    useLibraryStore.getState().deleteLibrary(asLibraryId(1));

    expect(useLibraryStore.getState().libraries).toEqual([lib2]);
  });

  it("re-resolves selectedLibraryId when deleted library was selected", () => {
    const clipboard = createLibrary({ id: asLibraryId(10), library_type: "clipboard" });
    const custom = createLibrary({ id: asLibraryId(20), library_type: "custom" });
    useLibraryStore.getState().setLibraries([clipboard, custom]);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(20));

    useLibraryStore.getState().deleteLibrary(asLibraryId(20));

    expect(useLibraryStore.getState().selectedLibraryId).toBe(10);
  });

  it("keeps selectedLibraryId when a different library is deleted", () => {
    const lib1 = createLibrary({ id: asLibraryId(1) });
    const lib2 = createLibrary({ id: asLibraryId(2) });
    useLibraryStore.getState().setLibraries([lib1, lib2]);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));

    useLibraryStore.getState().deleteLibrary(asLibraryId(2));

    expect(useLibraryStore.getState().selectedLibraryId).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// getSelectedLibrary
// ---------------------------------------------------------------------------
describe("useLibraryStore — getSelectedLibrary", () => {
  it("returns the library matching selectedLibraryId", () => {
    const lib1 = createLibrary({ id: asLibraryId(1), name: "First" });
    const lib2 = createLibrary({ id: asLibraryId(2), name: "Second" });
    useLibraryStore.getState().setLibraries([lib1, lib2]);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(2));

    expect(useLibraryStore.getState().getSelectedLibrary()?.name).toBe("Second");
  });

  it("returns undefined when no library matches", () => {
    const lib = createLibrary({ id: asLibraryId(1) });
    useLibraryStore.getState().setLibraries([lib]);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(999));

    expect(useLibraryStore.getState().getSelectedLibrary()).toBeUndefined();
  });

  it("returns undefined when selectedLibraryId is null", () => {
    expect(useLibraryStore.getState().getSelectedLibrary()).toBeUndefined();
  });
});
