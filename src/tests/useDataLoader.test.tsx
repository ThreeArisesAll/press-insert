import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockInvoke = vi.fn();
const mockListen = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

type DataLoaderModules = {
  useDataLoader: () => {
    isLoading: boolean;
    error: string | null;
    refetch: () => Promise<void>;
  };
  useAppStore: {
    getState: () => {
      libraries: Array<{ id: number; library_type: 'clipboard' | 'custom' }>;
      selectedLibraryId: number | null;
      contents: Array<{ id: number; library_id: number }>;
      setSelectedLibraryId: (id: number | null) => void;
    };
  };
  useContentStore: {
    getState: () => {
      contents: Array<{ id: number; library_id: number }>;
      lastAddedContentId: number | null;
      selectedContentId: number | null;
    };
  };
  useLibraryStore: {
    getState: () => {
      libraries: Array<{ id: number; library_type: 'clipboard' | 'custom' }>;
      selectedLibraryId: number | null;
    };
  };
};

async function loadFreshModules(): Promise<DataLoaderModules> {
  const [{ useDataLoader }, { useAppStore }, { useContentStore }, { useLibraryStore }] =
    await Promise.all([
      import('../hooks/useDataLoader'),
      import('../store/useAppStore'),
      import('../store/useContentStore'),
      import('../store/useLibraryStore'),
    ]);

  return {
    useDataLoader,
    useAppStore,
    useContentStore,
    useLibraryStore,
  };
}

describe('useDataLoader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
  });

  it('falls back to browser mode when Tauri globals are missing', async () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => { });
    delete (window as { __TAURI__?: unknown }).__TAURI__;
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

    const { useDataLoader } = await loadFreshModules();
    const { result } = renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.error).toBe('Running in browser mode - some features are not available');
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockListen).not.toHaveBeenCalled();
    expect(consoleWarnSpy).toHaveBeenCalled();
    consoleWarnSpy.mockRestore();
  });

  it('loads libraries and contents, then syncs app/content/library stores', async () => {
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke: () => Promise.resolve() },
    };

    const libraries = [
      {
        id: 10,
        name: 'Clipboard History',
        library_type: 'clipboard' as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
      {
        id: 20,
        name: 'Custom',
        library_type: 'custom' as const,
        position: 1,
        created_at: 1,
        updated_at: 1,
      },
    ];
    const clipboardContents = [
      {
        id: 1,
        library_id: 10,
        content_type: 'text' as const,
        text_value: 'a',
        image_path: null,
        position: 0,
        is_starred: false,
        created_at: 1,
        updated_at: 1,
      },
    ];
    const customContents = [
      {
        id: 2,
        library_id: 20,
        content_type: 'text' as const,
        text_value: 'b',
        image_path: null,
        position: 0,
        is_starred: false,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string) => {
      if (command === 'get_libraries') {
        return Promise.resolve(libraries);
      }
      if (command === 'get_contents_bulk') {
        return Promise.resolve([...clipboardContents, ...customContents]);
      }
      return Promise.resolve([]);
    });
    mockListen.mockResolvedValue(() => { });

    const { useDataLoader, useAppStore, useContentStore, useLibraryStore } = await loadFreshModules();
    const { result } = renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const appState = useAppStore.getState();
    const contentState = useContentStore.getState();
    const libraryState = useLibraryStore.getState();

    expect(appState.libraries.map((library) => library.id)).toEqual([10, 20]);
    expect(appState.contents.map((content) => content.id)).toEqual([1, 2]);
    expect(appState.selectedLibraryId).toBe(10);

    expect(contentState.contents.map((content) => content.id)).toEqual([1, 2]);
    expect(libraryState.libraries.map((library) => library.id)).toEqual([10, 20]);
    expect(libraryState.selectedLibraryId).toBe(10);
    expect(mockListen).toHaveBeenCalledWith('clipboard://new', expect.any(Function));
  });

  it('keeps stores empty when backend returns no libraries at startup', async () => {
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke: () => Promise.resolve() },
    };

    mockInvoke.mockImplementation((command: string) => {
      if (command === 'get_libraries') {
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });
    mockListen.mockResolvedValue(() => { });

    const { useDataLoader, useAppStore, useLibraryStore } = await loadFreshModules();
    const { result } = renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const appState = useAppStore.getState();
    const libraryState = useLibraryStore.getState();

    expect(appState.libraries).toEqual([]);
    expect(appState.selectedLibraryId).toBeNull();
    expect(libraryState.libraries).toEqual([]);
    expect(libraryState.selectedLibraryId).toBeNull();
  });

  it('reloads selected clipboard library on clipboard event and tracks new content id', async () => {
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke: () => Promise.resolve() },
    };

    const libraries = [
      {
        id: 10,
        name: 'Clipboard History',
        library_type: 'clipboard' as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === 'get_libraries') {
        return Promise.resolve(libraries);
      }
      if (command === 'get_contents_bulk') {
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === 'get_contents' && args?.libraryId === 10) {
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: 2,
            library_id: 10,
            content_type: 'text',
            text_value: 'new',
            image_path: null,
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
      return () => { };
    });

    const { useDataLoader, useContentStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(clipboardEventHandler).not.toBeNull();
    });

    await act(async () => {
      await clipboardEventHandler?.();
    });

    await waitFor(() => {
      expect(useContentStore.getState().lastAddedContentId).toBe(2);
      expect(useContentStore.getState().selectedContentId).toBe(2);
    });
  });

  it('refreshes clipboard library on clipboard event even when another library is selected', async () => {
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke: () => Promise.resolve() },
    };

    const libraries = [
      {
        id: 10,
        name: 'Clipboard History',
        library_type: 'clipboard' as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
      {
        id: 20,
        name: 'Custom',
        library_type: 'custom' as const,
        position: 1,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === 'get_libraries') {
        return Promise.resolve(libraries);
      }
      if (command === 'get_contents_bulk') {
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old-clip',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: 100,
            library_id: 20,
            content_type: 'text',
            text_value: 'custom',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === 'get_contents' && args?.libraryId === 10) {
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old-clip',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: 2,
            library_id: 10,
            content_type: 'text',
            text_value: 'new-clip',
            image_path: null,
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
      return () => { };
    });

    const { useDataLoader, useAppStore, useContentStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(clipboardEventHandler).not.toBeNull();
    });

    act(() => {
      useAppStore.getState().setSelectedLibraryId(20);
    });

    await act(async () => {
      await clipboardEventHandler?.();
    });

    await waitFor(() => {
      const clipboardIds = useAppStore
        .getState()
        .contents
        .filter((content) => content.library_id === 10)
        .map((content) => content.id);
      expect(clipboardIds).toEqual([1, 2]);
    });

    expect(useAppStore.getState().selectedLibraryId).toBe(20);
    expect(useContentStore.getState().lastAddedContentId).toBeNull();
  });

  it('syncs clipboard library on window focus when clipboard event was missed', async () => {
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke: () => Promise.resolve() },
    };

    const libraries = [
      {
        id: 10,
        name: 'Clipboard History',
        library_type: 'clipboard' as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === 'get_libraries') {
        return Promise.resolve(libraries);
      }
      if (command === 'get_contents_bulk') {
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === 'get_contents' && args?.libraryId === 10) {
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: 2,
            library_id: 10,
            content_type: 'text',
            text_value: 'from-missed-event',
            image_path: null,
            position: 1,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    mockListen.mockResolvedValue(() => { });

    const { useDataLoader, useAppStore } = await loadFreshModules();
    renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(useAppStore.getState().contents.map((content) => content.id)).toEqual([1]);
    });

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => {
      expect(
        useAppStore
          .getState()
          .contents
          .filter((content) => content.library_id === 10)
          .map((content) => content.id)
      ).toEqual([1, 2]);
    });
  });

  it('does not drop latest clipboard state for consecutive clipboard events', async () => {
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke: () => Promise.resolve() },
    };

    const libraries = [
      {
        id: 10,
        name: 'Clipboard History',
        library_type: 'clipboard' as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    let clipboardReloadCalls = 0;
    mockInvoke.mockImplementation((command: string, args?: { libraryId?: number }) => {
      if (command === 'get_libraries') {
        return Promise.resolve(libraries);
      }
      if (command === 'get_contents_bulk') {
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
        ]);
      }
      if (command === 'get_contents' && args?.libraryId === 10) {
        clipboardReloadCalls += 1;
        if (clipboardReloadCalls === 1) {
          return Promise.resolve([
            {
              id: 1,
              library_id: 10,
              content_type: 'text',
              text_value: 'old',
              image_path: null,
              position: 0,
              is_starred: false,
              created_at: 1,
              updated_at: 1,
            },
            {
              id: 2,
              library_id: 10,
              content_type: 'text',
              text_value: 'new-1',
              image_path: null,
              position: 1,
              is_starred: false,
              created_at: 1,
              updated_at: 1,
            },
          ]);
        }
        return Promise.resolve([
          {
            id: 1,
            library_id: 10,
            content_type: 'text',
            text_value: 'old',
            image_path: null,
            position: 0,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: 2,
            library_id: 10,
            content_type: 'text',
            text_value: 'new-1',
            image_path: null,
            position: 1,
            is_starred: false,
            created_at: 1,
            updated_at: 1,
          },
          {
            id: 3,
            library_id: 10,
            content_type: 'text',
            text_value: 'new-2',
            image_path: null,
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
      return () => { };
    });

    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1000);

    try {
      const { useDataLoader, useAppStore } = await loadFreshModules();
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
          useAppStore
            .getState()
            .contents
            .filter((content) => content.library_id === 10)
            .map((content) => content.id)
        ).toEqual([1, 2, 3]);
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('cleans up late clipboard listener registration after unmount', async () => {
    (window as { __TAURI__?: unknown }).__TAURI__ = {
      core: { invoke: () => Promise.resolve() },
    };

    const libraries = [
      {
        id: 10,
        name: 'Clipboard History',
        library_type: 'clipboard' as const,
        position: 0,
        created_at: 1,
        updated_at: 1,
      },
    ];

    mockInvoke.mockImplementation((command: string) => {
      if (command === 'get_libraries') {
        return Promise.resolve(libraries);
      }
      if (command === 'get_contents_bulk') {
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
        })
    );

    const { useDataLoader } = await loadFreshModules();
    const { unmount } = renderHook(() => useDataLoader());

    await waitFor(() => {
      expect(mockListen).toHaveBeenCalledWith('clipboard://new', expect.any(Function));
    });

    unmount();

    await act(async () => {
      resolveListen?.(lateUnlisten);
      await Promise.resolve();
    });

    expect(lateUnlisten).toHaveBeenCalledTimes(1);
  });
});
