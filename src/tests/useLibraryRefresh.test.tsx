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

vi.mock("../api", () => ({
  getContentsBulk: (...args: unknown[]) => mockGetContentsBulk(...args),
  getLibraries: () => mockInvoke("get_libraries"),
}));

import { useLibraryRefresh } from "../hooks/useLibraryRefresh";

describe("useLibraryRefresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();

    useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
    useContentDataStore.setState({ contents: [] });
  });

  describe("reloadAllData", () => {
    it("reloads libraries, contents, and updates selected library ID", async () => {
      const libraries = [
        createLibrary({ id: asLibraryId(10), library_type: LIBRARY_TYPE_CLIPBOARD }),
        createLibrary({ id: asLibraryId(20), library_type: "custom" }),
      ];
      const contents = [
        createContent({ id: asContentId(1), library_id: asLibraryId(10) }),
        createContent({ id: asContentId(2), library_id: asLibraryId(20) }),
      ];

      mockInvoke.mockImplementation((command: string) => {
        if (command === "get_libraries") return Promise.resolve(libraries);
        return Promise.resolve([]);
      });
      mockGetContentsBulk.mockResolvedValue(contents);

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        await result.current.reloadAllData();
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
        await result.current.reloadAllData();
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
        await result.current.reloadAllData();
      });

      expect(useLibraryStore.getState().selectedLibraryId).toBe(10);
    });

    it("handles API errors gracefully", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockInvoke.mockRejectedValue(new Error("Database error"));

      const { result } = renderHook(() => useLibraryRefresh());

      await act(async () => {
        await result.current.reloadAllData();
      });

      expect(consoleErrorSpy).toHaveBeenCalledWith("[useLibraryRefresh] Failed to reload all data:", expect.any(Error));
      consoleErrorSpy.mockRestore();
    });
  });
});
