import { asContentId, asLibraryId } from "../types";
import { act, renderHook, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { LIBRARY_TYPE_CLIPBOARD } from "../constants/library";
import { createContent, createLibrary } from "./helpers/contentFactory";

const mockInvoke = vi.fn();
const mockGetContentsBulk = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../api", () => ({ getContentsBulk: (...args: unknown[]) => mockGetContentsBulk(...args) }));

import { useLibraryRefresh } from "../hooks/useLibraryRefresh";

describe("useLibraryRefresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();

    useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
    useContentDataStore.setState({ contents: [] });
  });

  describe("syncLibrariesContents", () => {
    it("does nothing when libraryIds is empty", async () => {
      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        await result.current.syncLibrariesContents([]);
      });

      expect(mockGetContentsBulk).not.toHaveBeenCalled();
    });

    it("deduplicates library IDs before fetching", async () => {
      mockGetContentsBulk.mockResolvedValue([]);
      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.syncLibrariesContents([1, 1, 2, 2, 3]);
      });

      expect(mockGetContentsBulk).toHaveBeenCalledWith([1, 2, 3]);
    });

    it("replaces contents for specified libraries while preserving others", async () => {
      useContentDataStore.setState({
        contents: [
          createContent({ id: asContentId(1), library_id: asLibraryId(10) }),
          createContent({ id: asContentId(2), library_id: asLibraryId(10) }),
          createContent({ id: asContentId(3), library_id: asLibraryId(20) }),
        ],
      });

      const refreshedContent = createContent({ id: asContentId(100), library_id: asLibraryId(10) });
      mockGetContentsBulk.mockResolvedValue([refreshedContent]);

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.syncLibrariesContents([10]);
      });

      const contents = useContentDataStore.getState().contents;
      expect(contents.find((c) => c.id === asContentId(3))).toBeDefined();
      expect(contents.find((c) => c.id === asContentId(100))).toBeDefined();
      expect(contents.find((c) => c.id === asContentId(1))).toBeUndefined();
      expect(contents.find((c) => c.id === asContentId(2))).toBeUndefined();
    });

    it("handles API errors gracefully", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockGetContentsBulk.mockRejectedValue(new Error("Network error"));

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.syncLibrariesContents([10]);
      });

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "[useLibraryRefresh] Failed to sync library contents:",
        expect.any(Error),
      );
      consoleErrorSpy.mockRestore();
    });
  });

  describe("replaceLibraryContents", () => {
    it("replaces all contents for a specific library", async () => {
      useContentDataStore.setState({
        contents: [
          createContent({ id: asContentId(1), library_id: asLibraryId(10) }),
          createContent({ id: asContentId(2), library_id: asLibraryId(10) }),
          createContent({ id: asContentId(3), library_id: asLibraryId(20) }),
        ],
      });

      const newContents = [createContent({ id: asContentId(100), library_id: asLibraryId(10) }), createContent({ id: asContentId(101), library_id: asLibraryId(10) })];
      const { result } = renderHook(() => useLibraryRefresh());

      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.replaceLibraryContents(10, newContents);
      });

      const contents = useContentDataStore.getState().contents;
      expect(contents.filter((c) => c.library_id === 10).map((c) => c.id)).toEqual([100, 101]);
      expect(contents.filter((c) => c.library_id === 20).map((c) => c.id)).toEqual([3]);
    });

    it("handles replacing contents for a library with no existing contents", async () => {
      useContentDataStore.setState({ contents: [createContent({ id: asContentId(1), library_id: asLibraryId(20) })] });

      const newContents = [createContent({ id: asContentId(100), library_id: asLibraryId(10) })];
      const { result } = renderHook(() => useLibraryRefresh());

      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.replaceLibraryContents(10, newContents);
      });

      const contents = useContentDataStore.getState().contents;
      expect(contents.map((c) => c.id)).toEqual([1, 100]);
    });
  });

  describe("reloadAllDataAfterImport", () => {
    it("reloads libraries, contents, and updates selected library ID", async () => {
      const libraries = [
        createLibrary({ id: asLibraryId(10), library_type: LIBRARY_TYPE_CLIPBOARD }),
        createLibrary({ id: asLibraryId(20), library_type: "custom" }),
      ];
      const contents = [createContent({ id: asContentId(1), library_id: asLibraryId(10) }), createContent({ id: asContentId(2), library_id: asLibraryId(20) })];

      mockInvoke.mockImplementation((command: string) => {
        if (command === "get_libraries") return Promise.resolve(libraries);
        return Promise.resolve([]);
      });
      mockGetContentsBulk.mockResolvedValue(contents);

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        await result.current.reloadAllDataAfterImport();
      });

      expect(useLibraryStore.getState().libraries.map((l) => l.id)).toEqual([10, 20]);
      expect(useContentDataStore.getState().contents.map((c) => c.id)).toEqual([1, 2]);
      expect(useLibraryStore.getState().selectedLibraryId).toBe(10);
    });

    it("preserves selected library ID when it still exists after reload", async () => {
      useLibraryStore.setState({ selectedLibraryId: asLibraryId(20) });

      const libraries = [
        createLibrary({ id: asLibraryId(10), library_type: LIBRARY_TYPE_CLIPBOARD }),
        createLibrary({ id: asLibraryId(20), library_type: "custom" }),
      ];
      mockInvoke.mockImplementation((command: string) => {
        if (command === "get_libraries") return Promise.resolve(libraries);
        return Promise.resolve([]);
      });
      mockGetContentsBulk.mockResolvedValue([]);

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        await result.current.reloadAllDataAfterImport();
      });

      expect(useLibraryStore.getState().selectedLibraryId).toBe(20);
    });

    it("falls back to clipboard library when selected library no longer exists", async () => {
      useLibraryStore.setState({ selectedLibraryId: asLibraryId(999) });

      const libraries = [
        createLibrary({ id: asLibraryId(10), library_type: LIBRARY_TYPE_CLIPBOARD }),
        createLibrary({ id: asLibraryId(20), library_type: "custom" }),
      ];
      mockInvoke.mockImplementation((command: string) => {
        if (command === "get_libraries") return Promise.resolve(libraries);
        return Promise.resolve([]);
      });
      mockGetContentsBulk.mockResolvedValue([]);

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        await result.current.reloadAllDataAfterImport();
      });

      expect(useLibraryStore.getState().selectedLibraryId).toBe(10);
    });

    it("handles API errors gracefully", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockInvoke.mockRejectedValue(new Error("Database error"));

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        await result.current.reloadAllDataAfterImport();
      });

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "[useLibraryRefresh] Failed to reload data after import:",
        expect.any(Error),
      );
      consoleErrorSpy.mockRestore();
    });
  });
});
