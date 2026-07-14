import { asContentId, asLibraryId } from "../types";
import { act, renderHook, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockInvoke = vi.fn();
const mockListen = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));

type DataLoaderModules = {
  useDataLoader: () => { isLoading: boolean; error: string | null };
  useContentUiStore: { getState: () => { lastAddedContentId: number | null } };
  useContentDataStore: {
    getState: () => { contents: Array<{ id: number; library_id: number }>; selectedContentId: number | null };
  };
  useLibraryStore: {
    getState: () => {
      libraries: Array<{ id: number; library_type: "clipboard" | "custom" }>;
      selectedLibraryId: number | null;
      setSelectedLibraryId: (id: number | null) => void;
    };
  };
};

async function loadFreshModules(): Promise<DataLoaderModules> {
  const [{ useDataLoader }, { useContentUiStore }, { useContentDataStore }, { useLibraryStore }] = await Promise.all([
    import("../hooks/useDataLoader"),
    import("../store/useContentStore"),
    import("../store/useContentDataStore"),
    import("../store/useLibraryStore"),
  ]);

  return { useDataLoader, useContentUiStore, useContentDataStore, useLibraryStore };
}

describe("useDataLoader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
  });

  it("loads libraries and contents, then syncs app/content/library stores", async () => {
    const libraries = [
      {
        id: asContentId(10),
        name: "Clipboard History",
        library_type: "clipboard" as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
      {
        id: asContentId(20),
        name: "Custom",
        library_type: "custom" as const,
        position: 1,
        created_at: 1,
        updated_at: 1,
      },
    ];
    const clipboardContents = [
      {
        id: asContentId(1),
        library_id: asLibraryId(10),
        content_type: "text" as const,
        text_value: "a",
        file_path: null,
        position: 0,
        is_starred: false,
        created_at: 1,
        updated_at: 1,
      },
    ];
    const customContents = [
      {
        id: asContentId(2),
        library_id: asLibraryId(20),
        content_type: "text" as const,
        text_value: "b",
        file_path: null,
        position: 0,
        is_starred: false,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string) => {
      if (command === "get_libraries") {
        return Promise.resolve(libraries);
      }
      if (command === "get_contents_bulk") {
        return Promise.resolve([...clipboardContents, ...customContents]);
      }
      return Promise.resolve([]);
    });
    mockListen.mockResolvedValue(() => {});

    const { useDataLoader, useContentDataStore, useLibraryStore } = await loadFreshModules();
    const { result } = renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const contentDataState = useContentDataStore.getState();
    const libraryState = useLibraryStore.getState();

    expect(libraryState.libraries.map((library) => library.id)).toEqual([10, 20]);
    expect(contentDataState.contents.map((content) => content.id)).toEqual([1, 2]);
    expect(libraryState.selectedLibraryId).toBe(10);

    expect(contentDataState.contents.map((content) => content.id)).toEqual([1, 2]);
    expect(libraryState.libraries.map((library) => library.id)).toEqual([10, 20]);
    expect(libraryState.selectedLibraryId).toBe(10);
    expect(mockListen).toHaveBeenCalledWith("clipboard://new", expect.any(Function));
  });

  it("keeps stores empty when backend returns no libraries at startup", async () => {
    mockInvoke.mockImplementation((command: string) => {
      if (command === "get_libraries") {
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });
    mockListen.mockResolvedValue(() => {});

    const { useDataLoader, useLibraryStore } = await loadFreshModules();
    const { result } = renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const libraryState = useLibraryStore.getState();

    expect(libraryState.libraries).toEqual([]);
    expect(libraryState.selectedLibraryId).toBeNull();
    expect(libraryState.libraries).toEqual([]);
    expect(libraryState.selectedLibraryId).toBeNull();
  });

  it("reloads selected clipboard library on clipboard event and tracks new content id", async () => {
    const libraries = [
      {
        id: asContentId(10),
        name: "Clipboard History",
        library_type: "clipboard" as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === "get_libraries") {
        return Promise.resolve(libraries);
      }
      if (command === "get_contents_bulk") {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === "get_contents" && args?.libraryId === 10) {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: asContentId(2),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "new",
            file_path: null,
            position: 1,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    let clipboardEventHandler: (() => Promise<void>) | null = null;
    mockListen.mockImplementation(async (_eventName: string, handler: () => Promise<void>) => {
      clipboardEventHandler = handler;
      return () => {};
    });

    const { useDataLoader, useContentUiStore, useContentDataStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(clipboardEventHandler).not.toBeNull();
    });

    await act(async () => {
      await clipboardEventHandler?.();
    });

    await waitFor(() => {
      expect(useContentUiStore.getState().lastAddedContentId).toBe(2);
      expect(useContentDataStore.getState().selectedContentId).toBe(2);
    });
  });

  it("auto-selects content re-copied to top when only updated_at changed", async () => {
    const libraries = [
      {
        id: asContentId(10),
        name: "Clipboard History",
        library_type: "clipboard" as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === "get_libraries") {
        return Promise.resolve(libraries);
      }
      if (command === "get_contents_bulk") {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "hello",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      // After re-copy: same id, same position (already at top), but updated_at bumped
      if (command === "get_contents" && args?.libraryId === 10) {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "hello",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 2,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    let clipboardEventHandler: (() => Promise<void>) | null = null;
    mockListen.mockImplementation(async (_eventName: string, handler: () => Promise<void>) => {
      clipboardEventHandler = handler;
      return () => {};
    });

    const { useDataLoader, useContentUiStore, useContentDataStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(clipboardEventHandler).not.toBeNull();
    });

    await act(async () => {
      await clipboardEventHandler?.();
    });

    await waitFor(() => {
      expect(useContentUiStore.getState().lastAddedContentId).toBe(1);
      expect(useContentDataStore.getState().selectedContentId).toBe(1);
    });
  });

  it("refreshes clipboard library on clipboard event even when another library is selected", async () => {
    const libraries = [
      {
        id: asContentId(10),
        name: "Clipboard History",
        library_type: "clipboard" as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
      {
        id: asContentId(20),
        name: "Custom",
        library_type: "custom" as const,
        position: 1,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === "get_libraries") {
        return Promise.resolve(libraries);
      }
      if (command === "get_contents_bulk") {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old-clip",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: asContentId(100),
            library_id: asLibraryId(20),
            content_type: "text",
            text_value: "custom",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === "get_contents" && args?.libraryId === 10) {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old-clip",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: asContentId(2),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "new-clip",
            file_path: null,
            position: 1,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    let clipboardEventHandler: (() => Promise<void>) | null = null;
    mockListen.mockImplementation(async (_eventName: string, handler: () => Promise<void>) => {
      clipboardEventHandler = handler;
      return () => {};
    });

    const { useDataLoader, useLibraryStore, useContentUiStore, useContentDataStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(clipboardEventHandler).not.toBeNull();
    });

    act(() => {
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(20));
    });

    await act(async () => {
      await clipboardEventHandler?.();
    });

    await waitFor(() => {
      const clipboardIds = useContentDataStore
        .getState()
        .contents.filter((content) => content.library_id === 10)
        .map((content) => content.id);
      expect(clipboardIds).toEqual([1, 2]);
    });

    expect(useLibraryStore.getState().selectedLibraryId).toBe(20);
    expect(useContentUiStore.getState().lastAddedContentId).toBeNull();
  });

  it("syncs clipboard library on window focus when clipboard event was missed", async () => {
    const libraries = [
      {
        id: asContentId(10),
        name: "Clipboard History",
        library_type: "clipboard" as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === "get_libraries") {
        return Promise.resolve(libraries);
      }
      if (command === "get_contents_bulk") {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === "get_contents" && args?.libraryId === 10) {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: asContentId(2),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "from-missed-event",
            file_path: null,
            position: 1,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    mockListen.mockResolvedValue(() => {});

    const { useDataLoader, useContentDataStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(useContentDataStore.getState().contents.map((content) => content.id)).toEqual([1]);
    });

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => {
      expect(
        useContentDataStore
          .getState()
          .contents.filter((content) => content.library_id === 10)
          .map((content) => content.id),
      ).toEqual([1, 2]);
    });
  });

  it("does not drop latest clipboard state for consecutive clipboard events", async () => {
    const libraries = [
      {
        id: asContentId(10),
        name: "Clipboard History",
        library_type: "clipboard" as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    let clipboardReloadCalls = 0;
    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === "get_libraries") {
        return Promise.resolve(libraries);
      }
      if (command === "get_contents_bulk") {
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === "get_contents" && args?.libraryId === 10) {
        clipboardReloadCalls += 1;
        if (clipboardReloadCalls === 1) {
          return Promise.resolve([
            {
              id: asContentId(1),
              library_id: asLibraryId(10),
              content_type: "text",
              text_value: "old",
              file_path: null,
              position: 0,
              is_starred: false,
              created_at: 1,
              updated_at: 1,
            },
            {
              id: asContentId(2),
              library_id: asLibraryId(10),
              content_type: "text",
              text_value: "new-1",
              file_path: null,
              position: 1,
              is_starred: false,
              created_at: 1,
              updated_at: 1,
            },
          ]);
        }
        return Promise.resolve([
          {
            id: asContentId(1),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "old",
            file_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: asContentId(2),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "new-1",
            file_path: null,
            position: 1,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: asContentId(3),
            library_id: asLibraryId(10),
            content_type: "text",
            text_value: "new-2",
            file_path: null,
            position: 2,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    let clipboardEventHandler: (() => Promise<void>) | null = null;
    mockListen.mockImplementation(async (_eventName: string, handler: () => Promise<void>) => {
      clipboardEventHandler = handler;
      return () => {};
    });

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1000);

    try {
      const { useDataLoader, useContentDataStore } = await loadFreshModules();
      renderHook(() => useDataLoader());

      await waitFor(() => {
        expect(clipboardEventHandler).not.toBeNull();
      });

      await act(async () => {
        await clipboardEventHandler?.();
      });

      await act(async () => {
        await clipboardEventHandler?.();
      });

      await waitFor(() => {
        expect(
          useContentDataStore
            .getState()
            .contents.filter((content) => content.library_id === 10)
            .map((content) => content.id),
        ).toEqual([1, 2, 3]);
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("cleans up late clipboard listener registration after unmount", async () => {
    const libraries = [
      {
        id: asContentId(10),
        name: "Clipboard History",
        library_type: "clipboard" as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string) => {
      if (command === "get_libraries") {
        return Promise.resolve(libraries);
      }
      if (command === "get_contents_bulk") {
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });

    const lateUnlisten = vi.fn();
    let resolveListen: ((unlisten: () => void) => void) | null = null;
    mockListen.mockImplementation(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = resolve;
        }),
    );

    const { useDataLoader } = await loadFreshModules();
    const { unmount } = renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(mockListen).toHaveBeenCalledWith("clipboard://new", expect.any(Function));
    });

    unmount();

    await act(async () => {
      resolveListen?.(lateUnlisten);
      await Promise.resolve();
    });

    expect(lateUnlisten).toHaveBeenCalledTimes(1);
  });
});
