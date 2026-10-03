import { asContentId, asLibraryId } from "../types";
import { act, renderHook, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContent, createLibrary } from "./helpers/contentFactory";

const mockInvoke = vi.fn();
const mockListen = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));

type DataLoaderModules = {
  useDataLoader: () => { isLoading: boolean; error: string | null; retry: () => Promise<void> };
  useContentUiStore: { getState: () => { lastAddedContentId: number | null } };
  useContentDataStore: {
    getState: () => {
      contents: Array<{ id: number; library_id: number }>;
      selectedContentId: number | null;
      setContents: (contents: Array<{ id: number; library_id: number }>) => void;
    };
  };
  useLibraryStore: {
    getState: () => {
      libraries: Array<{ id: number; library_type: "clipboard" | "custom" }>;
      selectedLibraryId: number | null;
      setSelectedLibraryId: (id: number | null) => void;
    };
  };
  useModalStore: {
    getState: () => { openModal: (id: "createContent") => void; closeModal: (id: "createContent") => void };
  };
};

async function loadFreshModules(): Promise<DataLoaderModules> {
  const [{ useDataLoader }, { useContentUiStore }, { useContentDataStore }, { useLibraryStore }, { useModalStore }] =
    await Promise.all([
      import("../hooks/useDataLoader"),
      import("../store/useContentStore"),
      import("../store/useContentDataStore"),
      import("../store/useLibraryStore"),
      import("../store/useModalStore"),
    ]);

  return { useDataLoader, useContentUiStore, useContentDataStore, useLibraryStore, useModalStore };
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

  it("coalesces clipboard events while a modal is open and refreshes after it closes", async () => {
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
      if (command === "get_libraries") return Promise.resolve(libraries);
      if (command === "get_contents_bulk") return Promise.resolve([]);
      if (command === "get_contents" && args?.libraryId === 10) {
        clipboardReloadCalls += 1;
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });

    let clipboardEventHandler: (() => Promise<void>) | null = null;
    mockListen.mockImplementation(async (_eventName: string, handler: () => Promise<void>) => {
      clipboardEventHandler = handler;
      return () => {};
    });

    const { useDataLoader, useModalStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => expect(clipboardEventHandler).not.toBeNull());
    await waitFor(() => expect(clipboardReloadCalls).toBe(1));
    clipboardReloadCalls = 0;
    act(() => useModalStore.getState().openModal("createContent"));

    await act(async () => {
      await clipboardEventHandler?.();
      await clipboardEventHandler?.();
    });
    expect(clipboardReloadCalls).toBe(0);

    act(() => useModalStore.getState().closeModal("createContent"));

    await waitFor(() => expect(clipboardReloadCalls).toBe(1));
  });

  it("preserves both caches on bulk load failure and retries the complete query", async () => {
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
    let shouldFail = true;
    const recoveredContents = [
      {
        id: asContentId(100),
        library_id: asLibraryId(10),
        content_type: "text" as const,
        text_value: "recovered",
        file_path: null,
        position: 0,
        is_starred: false,
        created_at: 1,
        updated_at: 1,
      },
    ];
    mockInvoke.mockImplementation((command: string) => {
      if (command === "get_video_extension_config") return Promise.resolve({ image: [], video: [] });
      if (command === "get_libraries") return Promise.resolve(libraries);
      if (command === "get_contents_bulk") {
        return shouldFail ? Promise.reject(new Error("bulk failed")) : Promise.resolve(recoveredContents);
      }
      return Promise.resolve([]);
    });
    mockListen.mockResolvedValue(() => {});

    const { useDataLoader, useContentDataStore, useLibraryStore } = await loadFreshModules();
    const existing = {
      id: asContentId(99),
      library_id: asLibraryId(99),
      content_type: "text" as const,
      text_value: "existing",
      file_path: null,
      position: 0,
      is_starred: false,
      created_at: 1,
      updated_at: 1,
    };
    useContentDataStore.getState().setContents([existing]);

    const { result } = renderHook(() => useDataLoader());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBe("bulk failed");
    expect(useContentDataStore.getState().contents).toEqual([existing]);
    expect(useLibraryStore.getState().libraries).toEqual([]);
    expect(mockInvoke.mock.calls.some(([command]) => command === "get_contents")).toBe(false);

    shouldFail = false;
    await act(async () => result.current.retry());

    await waitFor(() => expect(result.current.error).toBeNull());
    expect(useContentDataStore.getState().contents).toEqual(recoveredContents);
  });

  it.each([asContentId(1), asContentId(2)])(
    "preserves explicit selection of %s while a clipboard query is pending",
    async (chosenId) => {
      const libraryId = asLibraryId(10);
      const libraries = [createLibrary({ id: libraryId, library_type: "clipboard" })];
      const first = createContent({ id: asContentId(1), library_id: libraryId });
      const second = createContent({ id: asContentId(2), library_id: libraryId, position: 1 });
      const added = createContent({ id: asContentId(3), library_id: libraryId });
      let queryReply: Promise<(typeof first)[]> | null = null;
      let finishRead!: (contents: (typeof first)[]) => void;
      let eventHandler!: () => Promise<void>;
      mockInvoke.mockImplementation((command: string) => {
        if (command === "get_video_extension_config") return Promise.resolve({ image: [], video: [] });
        if (command === "get_libraries") return Promise.resolve(libraries);
        if (command === "get_contents_bulk") return Promise.resolve([first, second]);
        if (command === "get_contents") return queryReply ?? Promise.resolve([first, second]);
        return Promise.resolve([]);
      });
      mockListen.mockImplementation(async (_event, handler) => {
        eventHandler = handler;
        return () => {};
      });
      const { useDataLoader, useContentDataStore } = await loadFreshModules();
      const { selectSingleContent } = await import("../store/stateActions");
      const { useSelectionStore } = await import("../store/useSelectionStore");
      const { result } = renderHook(() => useDataLoader());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      await waitFor(() => expect(eventHandler).toBeDefined());
      act(() => selectSingleContent(first.id, "content-list"));
      queryReply = new Promise((done) => (finishRead = done));
      let pending!: Promise<void>;
      act(() => {
        pending = eventHandler();
      });
      act(() => selectSingleContent(chosenId, "content-list"));
      await act(async () => {
        finishRead([added, { ...first, position: 1 }, { ...second, position: 2 }]);
        await pending;
      });

      expect(useContentDataStore.getState().selectedContentId).toBe(chosenId);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([chosenId]);
      expect(useContentDataStore.getState().contents.some((content) => content.id === added.id)).toBe(true);
    },
  );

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
