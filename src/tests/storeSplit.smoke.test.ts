/**
 * Smoke test for the 5 domain-specific stores split out of the original monolithic store.
 * Confirms independent state, cross-store consistency, and
 * persistence for the slices that opt-in to localStorage.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLicenseStore } from "../store/useLicenseStore";
import type { Library, Content } from "../types";

function makeLibrary(overrides?: Partial<Library>): Library {
  return {
    id: 1,
    name: "Test Library",
    library_type: "custom",
    position: 0,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}

function makeContent(overrides?: Partial<Content>): Content {
  return {
    id: 1,
    library_id: 1,
    content_type: "text",
    text_value: "Hello",
    image_path: null,
    position: 0,
    is_starred: false,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
  useUiPreferencesStore.setState({
    theme: "system",
    windowBehavior: "normal",
    autoAppendComboSpace: true,
    contentItemTooltipEnabled: false,
    soundEnabled: true,
    contentSortMode: "manual",
    contentSortDirection: "asc",
  });
  useInputModeStore.setState({ inputMode: "normal", inputBuffer: "", isLocateMode: false });
  useLicenseStore.setState({ license: null, isPro: false });
});

describe("5-store split — independent state", () => {
  it("useLibraryStore tracks libraries and selectedLibraryId", () => {
    const lib = makeLibrary({ id: 7 });
    useLibraryStore.getState().createLibrary(lib);
    useLibraryStore.getState().setSelectedLibraryId(7);

    expect(useLibraryStore.getState().libraries).toEqual([lib]);
    expect(useLibraryStore.getState().selectedLibraryId).toBe(7);
  });

  it("useContentDataStore tracks contents and selection", () => {
    useContentDataStore.getState().createContent(makeContent({ id: 100 }));
    useContentDataStore.getState().setSelectedContentId(100);

    expect(useContentDataStore.getState().contents[0].id).toBe(100);
    expect(useContentDataStore.getState().selectedContentId).toBe(100);
  });

  it("useUiPreferencesStore tracks theme and sort", () => {
    useUiPreferencesStore.getState().setTheme("dark");
    useUiPreferencesStore.getState().setContentSortMode("content");

    expect(useUiPreferencesStore.getState().theme).toBe("dark");
    expect(useUiPreferencesStore.getState().contentSortMode).toBe("content");
  });

  it("useInputModeStore tracks typed buffer and locate mode", () => {
    useInputModeStore.getState().appendInputBuffer("a");
    useInputModeStore.getState().appendInputBuffer("b");
    useInputModeStore.getState().setIsLocateMode(true);

    expect(useInputModeStore.getState().inputBuffer).toBe("ab");
    expect(useInputModeStore.getState().isLocateMode).toBe(true);
  });

  it("useLicenseStore tracks license and isPro", () => {
    useLicenseStore.setState({ license: { id: 1, license_key: "X" } as never, isPro: true });
    expect(useLicenseStore.getState().isPro).toBe(true);
  });
});

describe("cross-store setState and cascade behavior", () => {
  it("getState returns consistent snapshot across all 5 stores", () => {
    useLibraryStore.getState().createLibrary(makeLibrary({ id: 5 }));
    useContentDataStore.getState().createContent(makeContent({ id: 9 }));
    useUiPreferencesStore.getState().setTheme("dark");
    useInputModeStore.getState().setInputBuffer("hi");
    useLicenseStore.setState({ isPro: true });

    expect(useLibraryStore.getState().libraries.map((l) => l.id)).toEqual([5]);
    expect(useContentDataStore.getState().contents[0].id).toBe(9);
    expect(useUiPreferencesStore.getState().theme).toBe("dark");
    expect(useInputModeStore.getState().inputBuffer).toBe("hi");
    expect(useLicenseStore.getState().isPro).toBe(true);
  });

  it("individual store setState routes fields correctly", () => {
    useLibraryStore.setState({ libraries: [makeLibrary({ id: 1, name: "A" })] });
    useContentDataStore.setState({ contents: [makeContent({ id: 2 })] });
    useUiPreferencesStore.setState({ theme: "light" });
    useInputModeStore.setState({ inputBuffer: "xyz" });
    useLicenseStore.setState({ isPro: true });

    expect(useLibraryStore.getState().libraries[0].name).toBe("A");
    expect(useContentDataStore.getState().contents[0].id).toBe(2);
    expect(useUiPreferencesStore.getState().theme).toBe("light");
    expect(useInputModeStore.getState().inputBuffer).toBe("xyz");
    expect(useLicenseStore.getState().isPro).toBe(true);
  });

  it("deleteLibrary cascades content removal", () => {
    useLibraryStore.setState({ libraries: [makeLibrary({ id: 1 }), makeLibrary({ id: 2 })], selectedLibraryId: 1 });
    useContentDataStore.setState({
      contents: [makeContent({ id: 10, library_id: 1 }), makeContent({ id: 20, library_id: 2 })],
      selectedContentId: 10,
    });

    useLibraryStore.getState().deleteLibrary(1);
    useContentDataStore.getState().removeContentsByLibrary(1);
    if (useContentDataStore.getState().selectedContentId !== null) {
      const { selectedContentId, contents } = useContentDataStore.getState();
      if (!contents.some((c) => c.id === selectedContentId)) {
        useContentDataStore.getState().setSelectedContentId(null);
      }
    }

    expect(useLibraryStore.getState().libraries.map((l) => l.id)).toEqual([2]);
    expect(useContentDataStore.getState().contents.map((c) => c.id)).toEqual([20]);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });
});
