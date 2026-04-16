import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../store/useAppStore";
import { useLibraryStore } from "../store/useContentStore";
import type { Library } from "../types";

function createLibrary(overrides?: Partial<Library>): Library {
  return {
    id: overrides?.id ?? 1,
    name: overrides?.name ?? "Library",
    library_type: overrides?.library_type ?? "custom",
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

describe("useLibraryStore", () => {
  beforeEach(() => {
    useLibraryStore.setState({
      libraries: [
        createLibrary({
          id: 0,
          name: "Clipboard History",
          library_type: "clipboard",
          position: 0,
        }),
      ],
      selectedLibraryId: 0,
    });
  });

  it("falls back to an available library when removing the selected library", () => {
    const { result } = renderHook(() => useLibraryStore());

    act(() => {
      result.current.setLibraries([
        createLibrary({ id: 10, name: "Clipboard", library_type: "clipboard" }),
        createLibrary({ id: 20, name: "Custom A" }),
      ]);
      result.current.setSelectedLibraryId(20);
      result.current.removeLibrary(20);
    });

    expect(result.current.selectedLibraryId).toBe(10);
    expect(result.current.libraries.map((library) => library.id)).toEqual([10]);
  });

  it("keeps selectedLibraryId when removing a different library", () => {
    const { result } = renderHook(() => useLibraryStore());

    act(() => {
      result.current.setLibraries([
        createLibrary({ id: 10, name: "Clipboard", library_type: "clipboard" }),
        createLibrary({ id: 20, name: "Custom A" }),
        createLibrary({ id: 30, name: "Custom B" }),
      ]);
      result.current.setSelectedLibraryId(30);
      result.current.removeLibrary(20);
    });

    expect(result.current.selectedLibraryId).toBe(30);
    expect(result.current.libraries.map((library) => library.id)).toEqual([10, 30]);
  });

  it("delegates library domain writes to useAppStore", () => {
    const { result } = renderHook(() => useLibraryStore());

    act(() => {
      result.current.setLibraries([
        createLibrary({ id: 10, name: "Clipboard", library_type: "clipboard" }),
        createLibrary({ id: 20, name: "Custom A" }),
      ]);
      result.current.setSelectedLibraryId(20);
    });

    const appState = useAppStore.getState();
    expect(appState.libraries.map((library) => library.id)).toEqual([10, 20]);
    expect(appState.selectedLibraryId).toBe(20);
  });
});
