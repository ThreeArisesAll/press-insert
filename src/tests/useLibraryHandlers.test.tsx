/**
 * Tests for useLibraryHandlers hook.
 *
 * Covers all 12 exported handlers.
 * Uses dynamic import() for the hook to avoid module-hoisting complexity
 * with the partial mock of ../store/useContentStore.
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook, waitFor } from "./testUtils";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { useNotificationStore } from "../store";
import { createContent, createLibrary } from "./helpers/contentFactory";
import { I18nProvider } from "../i18n/I18nProvider";
import React from "react";

const mockCreateLibraryApi = vi.fn();
const mockUpdateLibraryApi = vi.fn();
const mockDeleteLibraryApi = vi.fn();
const mockReorderLibrariesApi = vi.fn();
const mockClearContentSelection = vi.fn();
const mockPlaySound = vi.fn();
const mockMoveContentsBetweenLibraries = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../api", () => ({
  createLibrary: (...args: unknown[]) => mockCreateLibraryApi(...args),
  updateLibrary: (...args: unknown[]) => mockUpdateLibraryApi(...args),
  deleteLibrary: (...args: unknown[]) => mockDeleteLibraryApi(...args),
  reorderLibraries: (...args: unknown[]) => mockReorderLibrariesApi(...args),
}));
vi.mock("../store/stateActions", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../store/stateActions")>();
  return { ...mod, clearContentSelection: (...args: unknown[]) => mockClearContentSelection(...args) };
});
vi.mock("../utils/sound", () => ({ playSound: (...args: unknown[]) => mockPlaySound(...args) }));
vi.mock("../store/useContentStore", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../store/useContentStore")>();
  return mod;
});
vi.mock("../store/useContentDataStore", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../store/useContentDataStore")>();
  return { ...mod, moveContentsBetweenLibraries: (...args: unknown[]) => mockMoveContentsBetweenLibraries(...args) };
});

const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(I18nProvider, null, children);

function setupStores() {
  useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
  useContentUiStore.setState({
    hoveredContentId: null,
    moveState: { isLoading: false, errorMessage: null },
    lastAddedContentId: null,
    sharedSwapContentIds: [],
    sharedSwapSourceLibraryId: null,
  });
  useNotificationStore.getState().clear();
}

async function renderHandlers(overrides?: Record<string, unknown>) {
  const { useLibraryHandlers } = await import("../hooks/useLibraryHandlers");
  const props = {
    libraryById: new Map<number, import("../types").Library>(),
    selectedLibraryId: asLibraryId(1),
    openRenameLibraryModal: vi.fn(),
    openDeleteLibraryModal: vi.fn(),
    openClearLibraryModal: vi.fn(),
    openCreateContentModal: vi.fn(),
    ...overrides,
  };
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  return { result: renderHook(() => useLibraryHandlers(props), { wrapper }).result, props };
}

describe("useLibraryHandlers", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    setupStores();
    mockCreateLibraryApi.mockResolvedValue(createLibrary({ id: asLibraryId(10), name: "New Lib", position: 1 }));
    mockUpdateLibraryApi.mockResolvedValue(createLibrary({ id: asLibraryId(1), name: "Updated" }));
    mockDeleteLibraryApi.mockResolvedValue(undefined);
    mockReorderLibrariesApi.mockResolvedValue(undefined);
    mockMoveContentsBetweenLibraries.mockResolvedValue({ ok: true });
  });

  describe("handleCreateLibrary", () => {
    it("creates library via API, adds to store, sets selected ID", async () => {
      const { result } = await renderHandlers();
      await act(async () => {
        await result.current.handleCreateLibrary("New Lib");
      });
      expect(mockCreateLibraryApi).toHaveBeenCalledWith("New Lib", "custom");
      expect(useLibraryStore.getState().libraries).toHaveLength(1);
      expect(useLibraryStore.getState().libraries[0].name).toBe("New Lib");
      expect(useLibraryStore.getState().selectedLibraryId).toBe(10);
    });

    it("throws when API call fails", async () => {
      mockCreateLibraryApi.mockRejectedValue(new Error("creation failed"));
      const { result } = await renderHandlers();
      await expect(result.current.handleCreateLibrary("Fail")).rejects.toThrow("creation failed");
      expect(useLibraryStore.getState().libraries).toHaveLength(0);
    });
  });

  describe("handleRenameLibrary", () => {
    it("renames library via API and updates store", async () => {
      useLibraryStore.setState({
        libraries: [createLibrary({ id: asLibraryId(1), name: "Old Name" })],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.handleRenameLibrary(1, "Updated Name");
      });
      expect(mockUpdateLibraryApi).toHaveBeenCalledWith(1, "Updated Name");
      expect(useLibraryStore.getState().libraries[0].name).toBe("Updated");
    });

    it("enqueues error notification when API call fails", async () => {
      mockUpdateLibraryApi.mockRejectedValue(new Error("rename failed"));
      useLibraryStore.setState({
        libraries: [createLibrary({ id: asLibraryId(1), name: "Old" })],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.handleRenameLibrary(1, "Fail");
      });
      expect(useNotificationStore.getState().notifications).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining("rename failed"), type: "error" }),
        ]),
      );
    });
  });

  describe("handleDeleteLibrary", () => {
    it("deletes library via API, removes from store and cascades content removal", async () => {
      useLibraryStore.setState({
        libraries: [createLibrary({ id: asLibraryId(1), name: "To Delete" })],
        selectedLibraryId: asLibraryId(1),
      });
      useContentDataStore.setState({
        contents: [
          createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
          createContent({ id: asContentId(2), library_id: asLibraryId(2) }),
        ],
      });
      const { result } = await renderHandlers();
      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.handleDeleteLibrary(1);
      });
      expect(mockDeleteLibraryApi).toHaveBeenCalledWith(1);
      expect(useLibraryStore.getState().libraries).toHaveLength(0);
      expect(useContentDataStore.getState().contents).toEqual([
        expect.objectContaining({ id: 2, library_id: asLibraryId(2) }),
      ]);
    });

    it("enqueues error notification when API call fails", async () => {
      mockDeleteLibraryApi.mockRejectedValue(new Error("delete failed"));
      const { result } = await renderHandlers();
      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.handleDeleteLibrary(99);
      });
      expect(useNotificationStore.getState().notifications).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining("delete failed"), type: "error" }),
        ]),
      );
    });
  });

  describe("handleClearLibrarySuccess", () => {
    it("filters out contents for selected library", async () => {
      useLibraryStore.setState({ selectedLibraryId: asLibraryId(1) });
      useContentDataStore.setState({
        contents: [
          createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
          createContent({ id: asContentId(2), library_id: asLibraryId(1) }),
          createContent({ id: asContentId(3), library_id: asLibraryId(2) }),
        ],
      });
      const { result } = await renderHandlers({ selectedLibraryId: asLibraryId(1) });
      act(() => {
        result.current.handleClearLibrarySuccess();
      });
      const remaining = useContentDataStore.getState().contents;
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe(3);
    });

    it("does nothing when selectedLibraryId is null", async () => {
      useLibraryStore.setState({ selectedLibraryId: null });
      useContentDataStore.setState({
        contents: [
          createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
          createContent({ id: asContentId(3), library_id: asLibraryId(2) }),
        ],
      });
      const { result } = await renderHandlers({ selectedLibraryId: null });
      act(() => {
        result.current.handleClearLibrarySuccess();
      });
      expect(useContentDataStore.getState().contents).toHaveLength(2);
    });
  });

  describe("handleMoveContents", () => {
    it("moves content between libraries and clears selection", async () => {
      const { result } = await renderHandlers();
      await act(async () => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        await result.current.handleMoveContents([1, 2], 5);
      });
      expect(mockMoveContentsBetweenLibraries).toHaveBeenCalledWith([1, 2], 5);
      expect(mockClearContentSelection).toHaveBeenCalledTimes(1);
    });
  });

  describe("handleMoveToLibrary", () => {
    it("moves swap contents to library, clears swap, plays sound", async () => {
      useContentUiStore.setState({
        sharedSwapContentIds: [asContentId(1), asContentId(2)],
        sharedSwapSourceLibraryId: asLibraryId(3),
      });
      const { result } = await renderHandlers();
      act(() => {
        result.current.handleMoveToLibrary("5");
      });
      await waitFor(() => expect(mockMoveContentsBetweenLibraries).toHaveBeenCalledWith([1, 2], 5));
      await waitFor(() => expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]));
      await waitFor(() => expect(mockPlaySound).toHaveBeenCalledWith("/sounds/success-3.mp3"));
    });

    it("does nothing when sharedSwapContentIds is empty", async () => {
      useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });
      const { result } = await renderHandlers();
      act(() => {
        result.current.handleMoveToLibrary("5");
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(mockMoveContentsBetweenLibraries).not.toHaveBeenCalled();
    });
  });

  describe("handleMoveLibraryLeft", () => {
    it("swaps position left via API and updates store", async () => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "A", position: 0 }),
          createLibrary({ id: asLibraryId(2), name: "B", position: 1 }),
          createLibrary({ id: asLibraryId(3), name: "C", position: 2 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        await result.current.handleMoveLibraryLeft("2");
      });
      expect(mockReorderLibrariesApi).toHaveBeenCalledWith([2, 1, 3]);
      const libs = useLibraryStore.getState().libraries;
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      expect(libs.find((l) => l.id === asContentId(2))?.position).toBe(0);
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      expect(libs.find((l) => l.id === asContentId(1))?.position).toBe(1);
    });

    it("returns early at leftmost position", async () => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "A", position: 0 }),
          createLibrary({ id: asLibraryId(2), name: "B", position: 1 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        await result.current.handleMoveLibraryLeft("1");
      });
      expect(mockReorderLibrariesApi).not.toHaveBeenCalled();
    });

    it("skips clipboard library in reorder list", async () => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "Clipboard", library_type: "clipboard", position: 0 }),
          createLibrary({ id: asLibraryId(2), name: "Custom A", position: 1 }),
          createLibrary({ id: asLibraryId(3), name: "Custom B", position: 2 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        await result.current.handleMoveLibraryLeft("3");
      });
      expect(mockReorderLibrariesApi).toHaveBeenCalledWith([3, 2]);
    });

    it("enqueues error notification when API call fails", async () => {
      mockReorderLibrariesApi.mockRejectedValue(new Error("reorder failed"));
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "A", position: 0 }),
          createLibrary({ id: asLibraryId(2), name: "B", position: 1 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        await result.current.handleMoveLibraryLeft("2");
      });
      expect(useNotificationStore.getState().notifications).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining("reorder failed"), type: "error" }),
        ]),
      );
    });
  });

  describe("handleMoveLibraryRight", () => {
    it("swaps position right via API and updates store", async () => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "A", position: 0 }),
          createLibrary({ id: asLibraryId(2), name: "B", position: 1 }),
          createLibrary({ id: asLibraryId(3), name: "C", position: 2 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        await result.current.handleMoveLibraryRight("1");
      });
      expect(mockReorderLibrariesApi).toHaveBeenCalledWith([2, 1, 3]);
      const libs = useLibraryStore.getState().libraries;
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      expect(libs.find((l) => l.id === asContentId(2))?.position).toBe(0);
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      expect(libs.find((l) => l.id === asContentId(1))?.position).toBe(1);
    });

    it("returns early at rightmost position", async () => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "A", position: 0 }),
          createLibrary({ id: asLibraryId(2), name: "B", position: 1 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      const { result } = await renderHandlers();
      await act(async () => {
        await result.current.handleMoveLibraryRight("2");
      });
      expect(mockReorderLibrariesApi).not.toHaveBeenCalled();
    });
  });

  describe("modal handlers", () => {
    it("handleRenameLibraryClick opens rename modal with parsed ID", async () => {
      const { result, props } = await renderHandlers();
      act(() => {
        result.current.handleRenameLibraryClick("42");
      });
      expect(props.openRenameLibraryModal).toHaveBeenCalledWith(42);
    });

    it("handleDeleteLibraryClick opens delete modal with parsed ID", async () => {
      const { result, props } = await renderHandlers();
      act(() => {
        result.current.handleDeleteLibraryClick("99");
      });
      expect(props.openDeleteLibraryModal).toHaveBeenCalledWith(99);
    });

    it("handleClearLibrary opens clear library modal", async () => {
      const { result, props } = await renderHandlers();
      act(() => {
        result.current.handleClearLibrary();
      });
      expect(props.openClearLibraryModal).toHaveBeenCalledTimes(1);
    });

    it("handleCreateContent opens create content modal", async () => {
      const { result, props } = await renderHandlers();
      act(() => {
        result.current.handleCreateContent();
      });
      expect(props.openCreateContentModal).toHaveBeenCalledTimes(1);
    });
  });
});
