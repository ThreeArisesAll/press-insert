import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, screen, waitFor } from "./testUtils";
import { DndContext } from "@dnd-kit/core";
import { ContentList } from "../components/ContentList";
import type { Content } from "../types";

const mockState = vi.hoisted(() => {
  const createContentMock = vi.fn();
  const getContentsMock = vi.fn();
  const setContentStoreContentsMock = vi.fn();
  const setAppStoreContentsMock = vi.fn();
  const setLastAddedContentIdMock = vi.fn();
  const clearLastAddedContentIdMock = vi.fn();
  const scrollToRowMock = vi.fn();

  const contentStoreState = {
    contents: [] as unknown[],
    selectedContentId: null as number | null,
    setSelectedContentId: vi.fn((id: number | null) => {
      contentStoreState.selectedContentId = id;
    }),
    updateContent: vi.fn(),
    setContents: (nextContents: unknown[]) => {
      setContentStoreContentsMock(nextContents);
      contentStoreState.contents = nextContents;
    },
    lastAddedContentId: null as number | null,
    clearLastAddedContentId: vi.fn(() => {
      clearLastAddedContentIdMock();
      contentStoreState.lastAddedContentId = null;
    }),
    setLastAddedContentId: (id: number | null) => {
      setLastAddedContentIdMock(id);
      contentStoreState.lastAddedContentId = id;
    },
  };

  const appStoreState = {
    contents: [] as unknown[],
    inputMode: "normal" as "normal" | "locate" | "combo",
    updateContent: vi.fn(),
    setContents: (nextContents: unknown[]) => {
      setAppStoreContentsMock(nextContents);
      appStoreState.contents = nextContents;
    },
  };

  const modalStoreState = {
    openEditContentModal: vi.fn(),
    openMoveContentModal: vi.fn(),
    openDeleteContentModal: vi.fn(),
    isAnyModalOpen: () => false,
  };

  const dropPlacementStore = {
    setProjectedDropPlacement: vi.fn(),
    clearProjectedDropPlacement: vi.fn(),
  };

  const dragSelectionStoreState = {
    draggedContentIds: [] as number[],
    sourceLibraryId: null as number | null,
  };

  const selectionStoreState = {
    selectedContentIds: [] as number[],
    selectionScope: null as "content-list" | "search-results" | null,
  };

  const useContentStore = vi.fn((selector?: (state: typeof contentStoreState) => unknown) => {
    return selector ? selector(contentStoreState) : contentStoreState;
  }) as unknown as {
    (selector?: (state: typeof contentStoreState) => unknown): unknown;
    getState: () => typeof contentStoreState;
  };
  useContentStore.getState = () => contentStoreState;

  const useAppStore = vi.fn((selector?: (state: typeof appStoreState) => unknown) => {
    return selector ? selector(appStoreState) : appStoreState;
  }) as unknown as {
    (selector?: (state: typeof appStoreState) => unknown): unknown;
    getState: () => typeof appStoreState;
  };
  useAppStore.getState = () => appStoreState;

  return {
    createContentMock,
    getContentsMock,
    setContentStoreContentsMock,
    setAppStoreContentsMock,
    setLastAddedContentIdMock,
    clearLastAddedContentIdMock,
    scrollToRowMock,
    contentStoreState,
    appStoreState,
    modalStoreState,
    dropPlacementStore,
    dragSelectionStoreState,
    selectionStoreState,
    useContentStore,
    useAppStore,
  };
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

vi.mock("react-window", async () => {
  const React = await vi.importActual<typeof import("react")>("react");

  const List = ({
    listRef,
    rowCount,
    rowComponent: RowComponent,
    rowProps,
    className,
    defaultHeight,
  }: {
    listRef?: React.MutableRefObject<{
      element: HTMLDivElement | null;
      scrollToRow: (config: { index: number; align?: string }) => void;
    } | null>;
    rowCount: number;
    rowComponent: React.ComponentType<{
      index: number;
      style: React.CSSProperties;
      [key: string]: unknown;
    }>;
    rowProps?: Record<string, unknown>;
    className?: string;
    defaultHeight?: number;
  }) => {
    const elementRef = React.useRef<HTMLDivElement | null>(null);

    React.useLayoutEffect(() => {
      if (!listRef) {
        return;
      }

      listRef.current = {
        element: elementRef.current,
        scrollToRow: mockState.scrollToRowMock,
      };

      return () => {
        if (listRef.current?.element === elementRef.current) {
          listRef.current = null;
        }
      };
    }, [listRef]);

    return (
      <div ref={elementRef} className={className} style={{ height: defaultHeight }}>
        {Array.from({ length: rowCount }, (_, index) => (
          <RowComponent key={index} index={index} style={{}} {...(rowProps ?? {})} />
        ))}
      </div>
    );
  };

  return {
    List,
  };
});

vi.mock("../api/tauri", () => ({
  createContent: (...args: unknown[]) => mockState.createContentMock(...args),
  getContents: (...args: unknown[]) => mockState.getContentsMock(...args),
}));

vi.mock("../components/AiActions", () => ({
  resolveAiMenuOptions: () => [],
  default: React.forwardRef<
    HTMLButtonElement,
    {
      content: Content;
      onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
    }
  >((props, ref) => (
    <button
      ref={ref}
      type="button"
      data-testid={`save-as-new-${props.content.id}`}
      onClick={(event) => {
        event.stopPropagation();
        void props
          .onSaveAsNewContent?.("AI generated result", props.content.library_id)
          .catch(() => {});
      }}
    >
      Save as New Content
    </button>
  )),
}));

vi.mock("../store", () => ({
  useContentStore: mockState.useContentStore,
  useAppStore: mockState.useAppStore,
  useContentSortMode: () => "manual",
  useContentSortDirection: () => "asc",
  useUIActions: () => ({ setContentSortMode: vi.fn() }),
  useModalStore: (selector?: (state: typeof mockState.modalStoreState) => unknown) => {
    return selector ? selector(mockState.modalStoreState) : mockState.modalStoreState;
  },
  useProjectedDropPlacementStore: (
    selector: (state: typeof mockState.dropPlacementStore) => unknown,
  ) => {
    return selector(mockState.dropPlacementStore);
  },
  useContentDragSelectionStore: (
    selector?: (state: typeof mockState.dragSelectionStoreState) => unknown,
  ) => {
    return selector
      ? selector(mockState.dragSelectionStoreState)
      : mockState.dragSelectionStoreState;
  },
  useSelectionStore: (selector?: (state: typeof mockState.selectionStoreState) => unknown) => {
    return selector ? selector(mockState.selectionStoreState) : mockState.selectionStoreState;
  },
}));

vi.mock("../store/selectedContentSync", () => ({
  getSelectedContentIdFromStore: () => mockState.contentStoreState.selectedContentId,
  setSelectedContentIdInStores: (id: number | null) => {
    mockState.contentStoreState.setSelectedContentId(id);
  },
  clearSelectedContentIdInStores: () => {
    mockState.contentStoreState.setSelectedContentId(null);
  },
  clearContentSelectionInStores: () => {
    mockState.contentStoreState.setSelectedContentId(null);
    mockState.selectionStoreState.selectedContentIds = [];
    mockState.selectionStoreState.selectionScope = null;
  },
  selectSingleContentInStores: (contentId: number, scope: "content-list" | "search-results") => {
    mockState.selectionStoreState.selectedContentIds = [contentId];
    mockState.selectionStoreState.selectionScope = scope;
    mockState.contentStoreState.setSelectedContentId(contentId);
    return [contentId];
  },
  toggleSingleContentInStores: (contentId: number, scope: "content-list" | "search-results") => {
    if (
      mockState.selectionStoreState.selectionScope === scope &&
      mockState.selectionStoreState.selectedContentIds.length === 1 &&
      mockState.selectionStoreState.selectedContentIds[0] === contentId
    ) {
      mockState.selectionStoreState.selectedContentIds = [];
      mockState.selectionStoreState.selectionScope = null;
      mockState.contentStoreState.setSelectedContentId(null);
      return [];
    }

    mockState.selectionStoreState.selectedContentIds = [contentId];
    mockState.selectionStoreState.selectionScope = scope;
    mockState.contentStoreState.setSelectedContentId(contentId);
    return [contentId];
  },
  toggleCtrlSelectedContentInStores: (
    contentId: number,
    scope: "content-list" | "search-results",
  ) => {
    const currentIds =
      mockState.selectionStoreState.selectionScope === scope
        ? mockState.selectionStoreState.selectedContentIds
        : [];
    const nextIds = currentIds.includes(contentId)
      ? currentIds.filter((id) => id !== contentId)
      : [...currentIds, contentId];
    mockState.selectionStoreState.selectedContentIds = nextIds;
    mockState.selectionStoreState.selectionScope = nextIds.length > 0 ? scope : null;
    mockState.contentStoreState.setSelectedContentId(nextIds[nextIds.length - 1] ?? null);
    return nextIds;
  },
  pruneSelectedContentIdsInStores: (
    validIds: number[],
    scope: "content-list" | "search-results",
  ) => {
    if (mockState.selectionStoreState.selectionScope !== scope) {
      return mockState.selectionStoreState.selectedContentIds;
    }
    mockState.selectionStoreState.selectedContentIds =
      mockState.selectionStoreState.selectedContentIds.filter((id) => validIds.includes(id));
    mockState.selectionStoreState.selectionScope =
      mockState.selectionStoreState.selectedContentIds.length > 0 ? scope : null;
    return mockState.selectionStoreState.selectedContentIds;
  },
  toggleSelectedContentIdInStores: (contentId: number) => {
    const nextSelectedContentId =
      mockState.contentStoreState.selectedContentId === contentId ? null : contentId;
    mockState.contentStoreState.setSelectedContentId(nextSelectedContentId);
    return nextSelectedContentId;
  },
}));

vi.mock("@dnd-kit/sortable", async () => {
  const actual = await vi.importActual<typeof import("@dnd-kit/sortable")>("@dnd-kit/sortable");
  return {
    ...actual,
    useSortable: vi.fn(() => ({
      attributes: {},
      listeners: {},
      setNodeRef: vi.fn(),
      transform: null,
      isDragging: false,
      transition: null,
    })),
  };
});

function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    rapid_id: overrides?.rapid_id ?? overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test content",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    note_text: overrides?.note_text ?? null,
    tags: overrides?.tags ?? [],
    is_starred: overrides?.is_starred ?? false,
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

describe("ContentList - Save as New Content sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.contentStoreState.lastAddedContentId = null;
    mockState.contentStoreState.selectedContentId = null;
    mockState.contentStoreState.contents = [];
    mockState.appStoreState.contents = [];
    mockState.dragSelectionStoreState.draggedContentIds = [];
    mockState.dragSelectionStoreState.sourceLibraryId = null;
    mockState.selectionStoreState.selectedContentIds = [];
    mockState.selectionStoreState.selectionScope = null;
  });

  it("updates both stores with shifted positions immediately after save as new", async () => {
    const existingContents = [
      createMockContent({
        id: 1,
        rapid_id: 1,
        library_id: 1,
        is_starred: true,
        position: 0,
        text_value: "starred",
      }),
      createMockContent({
        id: 2,
        rapid_id: 2,
        library_id: 1,
        is_starred: false,
        position: 1,
        text_value: "old A",
      }),
      createMockContent({
        id: 3,
        rapid_id: 3,
        library_id: 1,
        is_starred: false,
        position: 2,
        text_value: "old B",
      }),
    ];
    const newContent = createMockContent({
      id: 99,
      rapid_id: 99,
      library_id: 1,
      is_starred: false,
      position: 1,
      text_value: "AI generated result",
    });
    const refreshedContents = [
      existingContents[0],
      newContent,
      createMockContent({
        ...existingContents[1],
        position: 2,
      }),
      createMockContent({
        ...existingContents[2],
        position: 3,
      }),
    ];

    mockState.contentStoreState.contents = [...existingContents];
    mockState.appStoreState.contents = [...existingContents];
    mockState.createContentMock.mockResolvedValue(newContent);
    mockState.getContentsMock.mockResolvedValue(refreshedContents);

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={existingContents} libraryId={1} height={360} />
      </DndContext>,
    );

    fireEvent.click(screen.getByTestId("save-as-new-2"));

    await waitFor(() => {
      expect(mockState.createContentMock).toHaveBeenCalledWith(
        1,
        "text",
        "AI generated result",
        null,
        null,
        null,
        null,
      );
      expect(mockState.getContentsMock).toHaveBeenCalledWith(1);
    });

    await waitFor(() => {
      expect(mockState.setContentStoreContentsMock).toHaveBeenCalledTimes(1);
      expect(mockState.setAppStoreContentsMock).toHaveBeenCalledTimes(1);
      expect(mockState.setLastAddedContentIdMock).toHaveBeenCalledWith(99);
    });

    const contentStoreNext = mockState.setContentStoreContentsMock.mock.calls[0]?.[0] as Content[];
    const appStoreNext = mockState.setAppStoreContentsMock.mock.calls[0]?.[0] as Content[];
    const byId = new Map(contentStoreNext.map((content) => [content.id, content]));

    expect(contentStoreNext).toHaveLength(4);
    expect(appStoreNext).toEqual(contentStoreNext);
    expect(byId.get(1)?.position).toBe(0);
    expect(byId.get(99)?.position).toBe(1);
    expect(byId.get(2)?.position).toBe(2);
    expect(byId.get(3)?.position).toBe(3);
    expect(mockState.contentStoreState.setSelectedContentId).toHaveBeenCalledWith(99);
    expect(mockState.contentStoreState.selectedContentId).toBe(99);
  });

  it("keeps scroll targeting the new item on follow-up renders after save as new", async () => {
    const existingContents = [
      createMockContent({
        id: 1,
        rapid_id: 1,
        library_id: 1,
        is_starred: true,
        position: 0,
        text_value: "starred",
      }),
      createMockContent({
        id: 2,
        rapid_id: 2,
        library_id: 1,
        is_starred: false,
        position: 1,
        text_value: "old A",
      }),
      createMockContent({
        id: 3,
        rapid_id: 3,
        library_id: 1,
        is_starred: false,
        position: 2,
        text_value: "old B",
      }),
    ];
    const newContent = createMockContent({
      id: 99,
      rapid_id: 99,
      library_id: 1,
      is_starred: false,
      position: 1,
      text_value: "AI generated result",
    });
    const refreshedContents = [
      existingContents[0],
      newContent,
      createMockContent({
        ...existingContents[1],
        position: 2,
      }),
      createMockContent({
        ...existingContents[2],
        position: 3,
      }),
    ];

    mockState.contentStoreState.selectedContentId = 2;
    mockState.contentStoreState.contents = [...existingContents];
    mockState.appStoreState.contents = [...existingContents];
    mockState.createContentMock.mockResolvedValue(newContent);
    mockState.getContentsMock.mockResolvedValue(refreshedContents);

    const { rerender } = render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={[...existingContents]} libraryId={1} height={360} />
      </DndContext>,
    );

    fireEvent.click(screen.getByTestId("save-as-new-2"));

    await waitFor(() => {
      expect(mockState.contentStoreState.selectedContentId).toBe(99);
      expect(mockState.contentStoreState.lastAddedContentId).toBe(99);
    });

    rerender(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList
          contents={[...(mockState.appStoreState.contents as Content[])]}
          libraryId={1}
          height={360}
        />
      </DndContext>,
    );

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenLastCalledWith({
        index: 1,
        align: "start",
      });
    });

    mockState.contentStoreState.clearLastAddedContentId();

    rerender(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList
          contents={[...(mockState.appStoreState.contents as Content[])]}
          libraryId={1}
          height={360}
        />
      </DndContext>,
    );

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledTimes(1);
    });
  });

  it("does not mutate stores when create content fails", async () => {
    const existingContents = [
      createMockContent({
        id: 10,
        rapid_id: 10,
        library_id: 1,
        position: 0,
        text_value: "old A",
      }),
      createMockContent({
        id: 11,
        rapid_id: 11,
        library_id: 1,
        position: 1,
        text_value: "old B",
      }),
    ];

    mockState.contentStoreState.contents = [...existingContents];
    mockState.appStoreState.contents = [...existingContents];
    mockState.createContentMock.mockRejectedValue(new Error("create_content failed"));

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={existingContents} libraryId={1} height={360} />
      </DndContext>,
    );

    fireEvent.click(screen.getByTestId("save-as-new-10"));

    await waitFor(() => {
      expect(mockState.createContentMock).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(mockState.setContentStoreContentsMock).not.toHaveBeenCalled();
      expect(mockState.setAppStoreContentsMock).not.toHaveBeenCalled();
      expect(mockState.setLastAddedContentIdMock).not.toHaveBeenCalled();
    });
  });
});
