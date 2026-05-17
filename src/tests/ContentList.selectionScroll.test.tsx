import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "./testUtils";
import { DndContext } from "@dnd-kit/core";
import { ContentList } from "../components/ContentList";
import { DRAG_TEXT_ROW_HEIGHT } from "../components/ContentList/constants";
import type { Content } from "../types";

const mockState = vi.hoisted(() => {
  const scrollToRowMock = vi.fn();
  const scrollToMock = vi.fn(({ top }: { top: number; behavior?: string }) => {
    mockState.scrollTop = top;
  });

  const contentStoreState = {
    selectedContentId: null as number | null,
    updateContent: vi.fn(),
    lastAddedContentId: null as number | null,
    clearLastAddedContentId: vi.fn(),
    setLastAddedContentId: vi.fn(),
  };

  const appStoreState = {
    inputMode: "normal" as const,
    updateContent: vi.fn(),
  };

  const modalStoreState = {
    openEditContentModal: vi.fn(),
    openMoveContentModal: vi.fn(),
    openDeleteContentModal: vi.fn(),
    isAnyModalOpen: () => false,
  };

  const selectionStoreState = {
    selectedContentIds: [] as number[],
    selectionScope: null as "content-list" | "search-results" | null,
  };

  const dragSelectionStoreState = {
    draggedContentIds: [] as number[],
    sourceLibraryId: null as number | null,
  };

  const projectedDropPlacementStoreState = {
    setProjectedDropPlacement: vi.fn(),
    clearProjectedDropPlacement: vi.fn(),
  };

  return {
    scrollToRowMock,
    scrollToMock,
    scrollTop: 0,
    clientHeight: 0,
    scrollHeight: 0,
    listElement: null as HTMLDivElement | null,
    containerRect: null as DOMRect | null,
    rowRects: new Map<number, DOMRect>(),
    initialRenderRange: null as { start: number; stop: number } | null,
    onScrollToRow: null as
      | ((input: {
          index: number;
          rowCount: number;
          setRenderRange: React.Dispatch<React.SetStateAction<{ start: number; stop: number }>>;
        }) => void)
      | null,
    contentStoreState,
    appStoreState,
    modalStoreState,
    selectionStoreState,
    dragSelectionStoreState,
    projectedDropPlacementStoreState,
  };
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

vi.mock("../hooks/useGlobalKeydown", () => ({
  stopGlobalKeydownDispatch: vi.fn(),
  useGlobalKeydown: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  createContent: vi.fn(),
  getContents: vi.fn(),
  updateContentsPositions: vi.fn(),
}));

vi.mock("../store", () => ({
  useContentStore: vi.fn((selector?: (state: typeof mockState.contentStoreState) => unknown) =>
    selector ? selector(mockState.contentStoreState) : mockState.contentStoreState,
  ),
  useAppStore: vi.fn((selector?: (state: typeof mockState.appStoreState) => unknown) =>
    selector ? selector(mockState.appStoreState) : mockState.appStoreState,
  ),
  useContentSortMode: () => "manual",
  useContentSortDirection: () => "asc",
  useUIActions: () => ({ setContentSortMode: vi.fn() }),
  useModalStore: vi.fn((selector?: (state: typeof mockState.modalStoreState) => unknown) =>
    selector ? selector(mockState.modalStoreState) : mockState.modalStoreState,
  ),
  useSelectionStore: vi.fn((selector?: (state: typeof mockState.selectionStoreState) => unknown) =>
    selector ? selector(mockState.selectionStoreState) : mockState.selectionStoreState,
  ),
  useContentDragSelectionStore: vi.fn(
    (selector?: (state: typeof mockState.dragSelectionStoreState) => unknown) =>
      selector ? selector(mockState.dragSelectionStoreState) : mockState.dragSelectionStoreState,
  ),
  useProjectedDropPlacementStore: vi.fn(
    (selector?: (state: typeof mockState.projectedDropPlacementStoreState) => unknown) =>
      selector
        ? selector(mockState.projectedDropPlacementStoreState)
        : mockState.projectedDropPlacementStoreState,
  ),
}));

vi.mock("../components/ScrollEdgeIndicators", () => ({
  TopContentIndicator: () => null,
  MoreContentIndicator: () => null,
}));

vi.mock("../components/ContentList/VirtualizedContentRow", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");

  const createRect = (top: number, height: number): DOMRect =>
    ({
      x: 0,
      y: top,
      top,
      bottom: top + height,
      left: 0,
      right: 240,
      width: 240,
      height,
      toJSON: () => ({}),
    }) as DOMRect;

  return {
    VirtualizedContentRow: ({
      index,
      sortedContents,
    }: {
      index: number;
      sortedContents: Content[];
    }) => {
      const content = sortedContents[index];
      const rowRef = ReactModule.useRef<HTMLDivElement | null>(null);

      ReactModule.useLayoutEffect(() => {
        const element = rowRef.current;
        if (!element) {
          return;
        }

        Object.defineProperty(element, "getBoundingClientRect", {
          configurable: true,
          value: () => mockState.rowRects.get(content.id) ?? createRect(0, 0),
        });
      }, [content.id]);

      return (
        <div ref={rowRef} data-content-id={content.id}>
          {content.text_value ?? String(content.id)}
        </div>
      );
    },
  };
});

vi.mock("react-window", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");

  const List = ({
    listRef,
    rowCount,
    rowComponent: RowComponent,
    rowProps,
    className,
    defaultHeight,
    onRowsRendered,
  }: {
    listRef?: React.MutableRefObject<{
      readonly element: HTMLDivElement | null;
      scrollToRow: (config: { index: number; align?: string; behavior?: string }) => void;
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
    onRowsRendered?: (
      visibleRows: { startIndex: number; stopIndex: number },
      allRows: { startIndex: number; stopIndex: number },
    ) => void;
  }) => {
    const elementRef = ReactModule.useRef<HTMLDivElement | null>(null);
    const [renderRange, setRenderRange] = ReactModule.useState(() => {
      return mockState.initialRenderRange ?? { start: 0, stop: rowCount - 1 };
    });

    ReactModule.useEffect(() => {
      onRowsRendered?.(
        { startIndex: renderRange.start, stopIndex: renderRange.stop },
        { startIndex: renderRange.start, stopIndex: renderRange.stop },
      );
    }, [onRowsRendered, renderRange]);

    ReactModule.useLayoutEffect(() => {
      const element = elementRef.current;
      if (!element || !listRef) {
        return;
      }

      mockState.listElement = element;

      Object.defineProperty(element, "scrollTop", {
        configurable: true,
        get: () => mockState.scrollTop,
        set: (value: number) => {
          mockState.scrollTop = value;
        },
      });

      Object.defineProperty(element, "clientHeight", {
        configurable: true,
        get: () => (mockState.clientHeight > 0 ? mockState.clientHeight : (defaultHeight ?? 0)),
      });

      Object.defineProperty(element, "scrollHeight", {
        configurable: true,
        get: () =>
          mockState.scrollHeight > 0
            ? mockState.scrollHeight
            : mockState.clientHeight > 0
              ? mockState.clientHeight
              : (defaultHeight ?? 0),
      });

      Object.defineProperty(element, "getBoundingClientRect", {
        configurable: true,
        value: () =>
          mockState.containerRect ??
          ({
            x: 0,
            y: 0,
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            width: 0,
            height: 0,
            toJSON: () => ({}),
          } as DOMRect),
      });

      Object.defineProperty(element, "scrollTo", {
        configurable: true,
        value: mockState.scrollToMock,
      });

      listRef.current = {
        get element() {
          return elementRef.current;
        },
        scrollToRow: (config) => {
          mockState.scrollToRowMock(config);
          mockState.onScrollToRow?.({
            index: config.index,
            rowCount,
            setRenderRange,
          });
        },
      };

      return () => {
        if (mockState.listElement === elementRef.current) {
          mockState.listElement = null;
        }
        if (listRef.current?.element === elementRef.current) {
          listRef.current = null;
        }
      };
    }, [defaultHeight, listRef, rowCount]);

    return (
      <div ref={elementRef} className={className} style={{ height: defaultHeight }}>
        {Array.from(
          { length: Math.max(0, renderRange.stop - renderRange.start + 1) },
          (_, offset) => {
            const index = renderRange.start + offset;
            return <RowComponent key={index} index={index} style={{}} {...(rowProps ?? {})} />;
          },
        )}
      </div>
    );
  };

  return { List };
});

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  rapid_id: overrides.rapid_id ?? overrides.id ?? 1,
  library_id: overrides.library_id ?? 1,
  content_type: overrides.content_type ?? "text",
  text_value: overrides.text_value ?? `content-${overrides.id ?? 1}`,
  image_path: overrides.image_path ?? null,
  video_path: overrides.video_path ?? null,
  audio_path: overrides.audio_path ?? null,
  note_text: overrides.note_text ?? null,
  tags: overrides.tags ?? [],
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? 1,
  updated_at: overrides.updated_at ?? 1,
});

const createDomRect = (top: number, height: number): DOMRect =>
  ({
    x: 0,
    y: top,
    top,
    bottom: top + height,
    left: 0,
    right: 240,
    width: 240,
    height,
    toJSON: () => ({}),
  }) as DOMRect;

describe("ContentList selected-row auto scroll", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.scrollTop = 0;
    mockState.clientHeight = 0;
    mockState.scrollHeight = 0;
    mockState.listElement = null;
    mockState.containerRect = null;
    mockState.rowRects.clear();
    mockState.initialRenderRange = null;
    mockState.onScrollToRow = null;
    mockState.contentStoreState.selectedContentId = null;
    mockState.contentStoreState.lastAddedContentId = null;
    mockState.selectionStoreState.selectedContentIds = [];
    mockState.selectionStoreState.selectionScope = null;
    mockState.dragSelectionStoreState.draggedContentIds = [];
    mockState.dragSelectionStoreState.sourceLibraryId = null;
  });

  it("skips scrolling when the selected row is already fully visible, including after data refresh", () => {
    mockState.contentStoreState.selectedContentId = 2;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 3;

    const contents = [
      createContent({ id: 1, position: 0 }),
      createContent({ id: 2, position: 1 }),
      createContent({ id: 3, position: 2 }),
    ];

    const { rerender } = render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={contents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();

    rerender(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList
          contents={contents.map((content) => ({
            ...content,
            updated_at: content.updated_at + 1,
          }))}
          libraryId={1}
          height={mockState.clientHeight}
        />
      </DndContext>,
    );

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();
  });

  it("scrolls smoothly when a selected row moves out of view after list data reorders", () => {
    mockState.contentStoreState.selectedContentId = 2;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;

    const initialContents = [
      createContent({ id: 1, position: 0 }),
      createContent({ id: 2, position: 1 }),
      createContent({ id: 3, position: 2 }),
    ];

    const { rerender } = render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={initialContents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();

    rerender(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList
          contents={[
            createContent({ id: 1, position: 0 }),
            createContent({ id: 3, position: 1 }),
            createContent({ id: 2, position: 2 }),
          ]}
          libraryId={1}
          height={mockState.clientHeight}
        />
      </DndContext>,
    );

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
      index: 2,
      align: "auto",
      behavior: "auto",
    });
  });

  it("anchors oversized selected rows from the start edge when they cannot fully fit", () => {
    mockState.contentStoreState.selectedContentId = 3;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT;

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList
          contents={[
            createContent({ id: 1, position: 0 }),
            createContent({ id: 2, position: 1 }),
            createContent({
              id: 3,
              position: 2,
              content_type: "image",
              image_path: "preview.png",
              text_value: null,
            }),
          ]}
          libraryId={1}
          height={mockState.clientHeight}
        />
      </DndContext>,
    );

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
      index: 2,
      align: "start",
      behavior: "auto",
    });
  });

  it("uses rendered DOM measurements to correct clipped selected rows without redundant row scrolling", async () => {
    mockState.contentStoreState.selectedContentId = 2;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = DRAG_TEXT_ROW_HEIGHT * 5;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.rowRects.set(2, createDomRect(DRAG_TEXT_ROW_HEIGHT, DRAG_TEXT_ROW_HEIGHT + 25));

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList
          contents={[
            createContent({ id: 1, position: 0 }),
            createContent({ id: 2, position: 1 }),
            createContent({ id: 3, position: 2 }),
          ]}
          libraryId={1}
          height={mockState.clientHeight}
        />
      </DndContext>,
    );

    await waitFor(() => {
      expect(mockState.scrollToMock).toHaveBeenCalledWith({
        top: 25,
        behavior: "smooth",
      });
    });

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();
  });

  it("forces a missing selected tail row into the rendered range even when estimated offsets say it is already visible", async () => {
    const totalItems = 40;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      createContent({ id: index + 1, position: index }),
    );

    mockState.contentStoreState.selectedContentId = 11;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalItems * DRAG_TEXT_ROW_HEIGHT;
    mockState.scrollTop = DRAG_TEXT_ROW_HEIGHT * 9;
    mockState.initialRenderRange = { start: 0, stop: 4 };
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index - 1, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      setRenderRange({ start, stop });
    };

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={contents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
        index: 10,
        align: "end",
        behavior: "auto",
      });
    });
  });

  it("forces a missing selected head row back into the rendered range when the current overscan sits below it", async () => {
    const totalItems = 40;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      createContent({ id: index + 1, position: index }),
    );

    mockState.contentStoreState.selectedContentId = 10;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalItems * DRAG_TEXT_ROW_HEIGHT;
    mockState.scrollTop = DRAG_TEXT_ROW_HEIGHT * 9;
    mockState.initialRenderRange = { start: 15, stop: 19 };
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      setRenderRange({ start, stop });
    };

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={contents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
        index: 9,
        align: "start",
        behavior: "auto",
      });
    });
  });

  it("keeps retrying deterministic row rendering until the missing selected row enters overscan", async () => {
    const totalItems = 40;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      createContent({ id: index + 1, position: index }),
    );

    mockState.contentStoreState.selectedContentId = 11;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalItems * DRAG_TEXT_ROW_HEIGHT;
    mockState.scrollTop = DRAG_TEXT_ROW_HEIGHT * 9;
    mockState.initialRenderRange = { start: 0, stop: 2 };

    let renderAttempt = 0;
    mockState.onScrollToRow = ({ setRenderRange }) => {
      renderAttempt += 1;
      if (renderAttempt === 1) {
        setRenderRange({ start: 6, stop: 8 });
        return;
      }

      setRenderRange({ start: 9, stop: 11 });
    };

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={contents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledTimes(2);
    });

    expect(mockState.scrollToRowMock).toHaveBeenNthCalledWith(1, {
      index: 10,
      align: "end",
      behavior: "auto",
    });
    expect(mockState.scrollToRowMock).toHaveBeenNthCalledWith(2, {
      index: 10,
      align: "end",
      behavior: "auto",
    });
  });

  it("keeps the last selected row fully visible in long virtualized lists after jumping to the tail", async () => {
    const totalItems = 320;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      createContent({ id: index + 1, position: index }),
    );
    const lastContentId = totalItems;
    const totalHeight = totalItems * DRAG_TEXT_ROW_HEIGHT;

    mockState.contentStoreState.selectedContentId = lastContentId;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalHeight;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.initialRenderRange = { start: 0, stop: 4 };
    mockState.rowRects.set(
      lastContentId,
      createDomRect(DRAG_TEXT_ROW_HEIGHT, DRAG_TEXT_ROW_HEIGHT + 28),
    );
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index - 1, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      mockState.scrollTop = totalHeight - mockState.clientHeight - 28;
      setRenderRange({ start, stop });
    };

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={contents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
        index: totalItems - 1,
        align: "auto",
        behavior: "auto",
      });
    });

    await waitFor(() => {
      expect(mockState.scrollToMock).toHaveBeenCalledWith({
        top: totalHeight - mockState.clientHeight,
        behavior: "smooth",
      });
    });
  });

  it("keeps a lower paged target row fully visible in long virtualized lists", async () => {
    const totalItems = 320;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      createContent({ id: index + 1, position: index }),
    );
    const pageDownTargetContentId = 20;
    const totalHeight = totalItems * DRAG_TEXT_ROW_HEIGHT;

    mockState.contentStoreState.selectedContentId = pageDownTargetContentId;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalHeight;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.initialRenderRange = { start: 0, stop: 4 };
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index - 1, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      mockState.scrollTop = index * DRAG_TEXT_ROW_HEIGHT - 28;
      setRenderRange({ start, stop });
    };

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={contents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    mockState.rowRects.set(
      pageDownTargetContentId,
      createDomRect(DRAG_TEXT_ROW_HEIGHT, DRAG_TEXT_ROW_HEIGHT + 28),
    );

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
        index: pageDownTargetContentId - 1,
        align: "auto",
        behavior: "auto",
      });
    });

    await waitFor(() => {
      expect(mockState.scrollToMock).toHaveBeenCalledWith({
        top: 931,
        behavior: "smooth",
      });
    });
  });

  it("uses scroll progress events to finish tail alignment after the row becomes measurable", async () => {
    const totalItems = 320;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      createContent({ id: index + 1, position: index }),
    );
    const lastContentId = totalItems;
    const totalHeight = totalItems * DRAG_TEXT_ROW_HEIGHT;

    mockState.contentStoreState.selectedContentId = lastContentId;
    mockState.clientHeight = DRAG_TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalHeight;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.initialRenderRange = { start: totalItems - 3, stop: totalItems - 1 };

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={contents} libraryId={1} height={mockState.clientHeight} />
      </DndContext>,
    );

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
      index: totalItems - 1,
      align: "auto",
      behavior: "auto",
    });

    mockState.scrollTop = totalHeight - mockState.clientHeight - 28;
    mockState.rowRects.set(
      lastContentId,
      createDomRect(DRAG_TEXT_ROW_HEIGHT, DRAG_TEXT_ROW_HEIGHT + 28),
    );

    const scrollElement = mockState.listElement;
    expect(scrollElement).not.toBeNull();
    scrollElement?.dispatchEvent(new Event("scroll"));

    await waitFor(() => {
      expect(mockState.scrollToMock).toHaveBeenCalledWith({
        top: totalHeight - mockState.clientHeight,
        behavior: "smooth",
      });
    });
  });
});
