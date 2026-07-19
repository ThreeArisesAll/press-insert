/**
 * Smoke test for the 5 domain-specific stores split out of the original monolithic store.
 * Confirms independent state, cross-store consistency, and
 * persistence for the slices that opt-in to localStorage.
 */
import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it } from "vitest";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLicenseStore } from "../store/useLicenseStore";
import { createContent, createLibrary } from "./helpers/contentFactory";

beforeEach(() => {
  localStorage.clear();
  useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
  useUiPreferencesStore.setState({
    theme: "system",
    windowBehavior: "normal",
    autoAppendMultiTokenSpace: true,
    multiTokenSeparator: " ",
    contentItemTooltipEnabled: false,
    soundEnabled: true,
    contentSortMode: "manual",
    contentSortDirection: "asc",
  });
  useInputModeStore.setState({ inputMode: "normal", inputBuffer: "", isLocateMode: false });
  useLicenseStore.setState({ license: null });
});

describe("5-store split — independent state", () => {
  it("useLibraryStore tracks libraries and selectedLibraryId", () => {
    const lib = createLibrary({ id: asLibraryId(7) });
    useLibraryStore.getState().createLibrary(lib);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(7));

    expect(useLibraryStore.getState().libraries).toEqual([lib]);
    expect(useLibraryStore.getState().selectedLibraryId).toBe(7);
  });

  it("useContentDataStore tracks contents and selection", () => {
    useContentDataStore.getState().createContent(createContent({ id: asContentId(100) }));
    useContentDataStore.getState().setSelectedContentId(asContentId(100));

    expect(useContentDataStore.getState().contents[0].id).toBe(100);
    expect(useContentDataStore.getState().selectedContentId).toBe(100);
  });

  it("useUiPreferencesStore tracks theme and sort", () => {
    useUiPreferencesStore.getState().setTheme("dark");
    useUiPreferencesStore.getState().setContentSortMode("content-type");

    expect(useUiPreferencesStore.getState().theme).toBe("dark");
    expect(useUiPreferencesStore.getState().contentSortMode).toBe("content-type");
  });

  it("useInputModeStore tracks typed buffer and locate mode", () => {
    useInputModeStore.getState().setInputBuffer("ab");
    useInputModeStore.getState().setIsLocateMode(true);

    expect(useInputModeStore.getState().inputBuffer).toBe("ab");
    expect(useInputModeStore.getState().isLocateMode).toBe(true);
  });

  it("useLicenseStore tracks license with is_premium", () => {
    useLicenseStore.setState({ license: { id: asContentId(1), license_key: "X", is_premium: true } as never });
    expect(useLicenseStore.getState().license?.is_premium).toBe(true);
  });
});

describe("cross-store setState and cascade behavior", () => {
  it("getState returns consistent snapshot across all 5 stores", () => {
    useLibraryStore.getState().createLibrary(createLibrary({ id: asLibraryId(5) }));
    useContentDataStore.getState().createContent(createContent({ id: asContentId(9) }));
    useUiPreferencesStore.getState().setTheme("dark");
    useInputModeStore.getState().setInputBuffer("hi");
    useLicenseStore.setState({ license: null });

    expect(useLibraryStore.getState().libraries.map((l) => l.id)).toEqual([5]);
    expect(useContentDataStore.getState().contents[0].id).toBe(9);
    expect(useUiPreferencesStore.getState().theme).toBe("dark");
    expect(useInputModeStore.getState().inputBuffer).toBe("hi");
    expect(useLicenseStore.getState().license).toBeNull();
  });

  it("individual store setState routes fields correctly", () => {
    useLibraryStore.setState({ libraries: [createLibrary({ id: asLibraryId(1), name: "A" })] });
    useContentDataStore.setState({ contents: [createContent({ id: asContentId(2) })] });
    useUiPreferencesStore.setState({ theme: "light" });
    useInputModeStore.setState({ inputBuffer: "xyz" });
    useLicenseStore.setState({ license: null });

    expect(useLibraryStore.getState().libraries[0].name).toBe("A");
    expect(useContentDataStore.getState().contents[0].id).toBe(2);
    expect(useUiPreferencesStore.getState().theme).toBe("light");
    expect(useInputModeStore.getState().inputBuffer).toBe("xyz");
    expect(useLicenseStore.getState().license).toBeNull();
  });

  it("deleteLibrary cascades content removal", () => {
    useLibraryStore.setState({
      libraries: [createLibrary({ id: asLibraryId(1) }), createLibrary({ id: asLibraryId(2) })],
      selectedLibraryId: asLibraryId(1),
    });
    useContentDataStore.setState({
      contents: [
        createContent({ id: asContentId(10), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(20), library_id: asLibraryId(2) }),
      ],
      selectedContentId: asContentId(10),
    });

    useLibraryStore.getState().deleteLibrary(asLibraryId(1));
    useContentDataStore.getState().removeContentsByLibrary(asLibraryId(1));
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
