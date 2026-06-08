import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "./testUtils";
import { ContentList } from "../components/ContentList";
import { TEXT_ROW_HEIGHT } from "../components/ContentList/constants";
import type { Content } from "../types";
import { createContent } from "./helpers/contentFactory";

const mockState = vi.hoisted(() => {
  const scrollToRowMock = vi.fn();
  const scrollToMock = vi.fn(({ top }: { top: number; behavior?: string }) => {
    mockState.scrollTop = top;
  });

  const inputModeStoreState = { inputMode: "normal" as const };

  const contentDataStoreState = {
    selectedContentId: null as number | null,
    focusContentId: null as number | null,
    setFocusContentId: vi.fn(),
    updateContent: vi.fn(),
    setContents: vi.fn(),
  };

  const contentUiStoreState = {
    lastAddedContentId: null as number | null,
    clearLastAddedContentId: vi.fn(),
    setLastAddedContentId: vi.fn(),
  };

  const modalStoreState = {
    openModal: vi.fn(),
    closeModal: vi.fn(),
    isModalOpen: () => false,
    getModalParams: () => undefined,
    isAnyModalOpen: () => false,
    updateModalParams: vi.fn(),
    closeAllModals: vi.fn(),
    registerExternalDialog: vi.fn(),
    unregisterExternalDialog: vi.fn(),
    openModals: new Map(),
    externalDialogOpenCount: 0,
  };

  const selectionStoreState = {
    selectedContentIds: [] as number[],
    selectionScope: null as "content-list" | "search-results" | null,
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
    contentDataStoreState,
    contentUiStoreState,
    inputModeStoreState,
    modalStoreState,
    selectionStoreState,
  };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../hooks/useGlobalKeydown", () => ({ stopGlobalKeydownDispatch: vi.fn(), useGlobalKeydown: vi.fn() }));

vi.mock("../api", () => ({ createContent: vi.fn(), getContents: vi.fn(), updateContentsPositions: vi.fn() }));

vi.mock("../store", () => ({
  useContentDataStore: Object.assign(
    vi.fn((selector?: (state: typeof mockState.contentDataStoreState) => unknown) =>
      selector ? selector(mockState.contentDataStoreState) : mockState.contentDataStoreState,
    ),
    { getState: () => mockState.contentDataStoreState },
  ),
  useInputModeStore: vi.fn((selector?: (state: typeof mockState.inputModeStoreState) => unknown) =>
    selector ? selector(mockState.inputModeStoreState) : mockState.inputModeStoreState,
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
  useContentUiStore: vi.fn(
    (
      selector?: (
        state: typeof mockState.contentUiStoreState & {
          sharedSwapContentIds: number[];
          sharedSwapSourceLibraryId: number | null;
        },
      ) => unknown,
    ) => {
      const state = {
        ...mockState.contentUiStoreState,
        sharedSwapContentIds: [] as number[],
        sharedSwapSourceLibraryId: null as number | null,
      };
      return selector ? selector(state) : state;
    },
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
    VirtualizedContentRow: ({ index, sortedContents }: { index: number; sortedContents: Content[] }) => {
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
    rowComponent: React.ComponentType<{ index: number; style: React.CSSProperties; [key: string]: unknown }>;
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
          mockState.scrollHeight > 0 ? mockState.scrollHeight
          : mockState.clientHeight > 0 ? mockState.clientHeight
          : (defaultHeight ?? 0),
      });

      Object.defineProperty(element, "getBoundingClientRect", {
        configurable: true,
        value: () =>
          mockState.containerRect ??
          ({ x: 0, y: 0, top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) } as DOMRect),
      });

      Object.defineProperty(element, "scrollTo", { configurable: true, value: mockState.scrollToMock });

      listRef.current = {
        get element() {
          return elementRef.current;
        },
        scrollToRow: (config) => {
          mockState.scrollToRowMock(config);
          mockState.onScrollToRow?.({ index: config.index, rowCount, setRenderRange });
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
        {Array.from({ length: Math.max(0, renderRange.stop - renderRange.start + 1) }, (_, offset) => {
          const index = renderRange.start + offset;
          return <RowComponent key={index} index={index} style={{}} {...(rowProps ?? {})} />;
        })}
      </div>
    );
  };

  return { List };
});

const createDomRect = (top: number, height: number): DOMRect =>
  ({ x: 0, y: top, top, bottom: top + height, left: 0, right: 240, width: 240, height, toJSON: () => ({}) }) as DOMRect;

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
    mockState.contentDataStoreState.selectedContentId = null;
    mockState.contentUiStoreState.lastAddedContentId = null;
    mockState.selectionStoreState.selectedContentIds = [];
    mockState.selectionStoreState.selectionScope = null;
  });

  it("skips scrolling when the selected row is already fully visible, including after data refresh", () => {
    mockState.contentDataStoreState.selectedContentId = 2;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 3;

    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];

    const { rerender } = render(
      <ContentList contents={contents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />,
    );

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();

    rerender(
      <ContentList
        contents={contents.map((content) => ({ ...content, updated_at: content.updated_at + 1 }))}
        libraryId={asLibraryId(1)}
        height={mockState.clientHeight}
      />,
    );

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();
  });

  it("scrolls smoothly when a selected row moves out of view after list data reorders", () => {
    mockState.contentDataStoreState.selectedContentId = 2;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;

    const initialContents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];

    const { rerender } = render(
      <ContentList contents={initialContents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />,
    );

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();

    rerender(
      <ContentList
        contents={[
          createContent({ id: asContentId(1), position: 0 }),
          createContent({ id: asContentId(3), position: 1 }),
          createContent({ id: asContentId(2), position: 2 }),
        ]}
        libraryId={asLibraryId(1)}
        height={mockState.clientHeight}
      />,
    );

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({ index: 2, align: "auto", behavior: "auto" });
  });

  it("anchors oversized selected rows from the start edge when they cannot fully fit", () => {
    mockState.contentDataStoreState.selectedContentId = 3;
    mockState.clientHeight = TEXT_ROW_HEIGHT;

    render(
      <ContentList
        contents={[
          createContent({ id: asContentId(1), position: 0 }),
          createContent({ id: asContentId(2), position: 1 }),
          createContent({
            id: asContentId(3),
            position: 2,
            content_type: "file",
            file_path: "preview.png",
            text_value: null,
          }),
        ]}
        libraryId={asLibraryId(1)}
        height={mockState.clientHeight}
      />,
    );

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({ index: 2, align: "start", behavior: "auto" });
  });

  it("uses rendered DOM measurements to correct clipped selected rows without redundant row scrolling", async () => {
    mockState.contentDataStoreState.selectedContentId = 2;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = TEXT_ROW_HEIGHT * 5;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.rowRects.set(2, createDomRect(TEXT_ROW_HEIGHT, TEXT_ROW_HEIGHT + 25));

    render(
      <ContentList
        contents={[
          createContent({ id: asContentId(1), position: 0 }),
          createContent({ id: asContentId(2), position: 1 }),
          createContent({ id: asContentId(3), position: 2 }),
        ]}
        libraryId={asLibraryId(1)}
        height={mockState.clientHeight}
      />,
    );

    await waitFor(() => {
      expect(mockState.scrollToMock).toHaveBeenCalledWith({ top: 25, behavior: "auto" });
    });

    expect(mockState.scrollToRowMock).not.toHaveBeenCalled();
  });

  it("forces a missing selected tail row into the rendered range even when estimated offsets say it is already visible", async () => {
    const totalItems = 40;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, position: index }),
    );

    mockState.contentDataStoreState.selectedContentId = 11;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalItems * TEXT_ROW_HEIGHT;
    mockState.scrollTop = TEXT_ROW_HEIGHT * 9;
    mockState.initialRenderRange = { start: 0, stop: 4 };
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index - 1, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      setRenderRange({ start, stop });
    };

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />);

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledWith({ index: 10, align: "end", behavior: "auto" });
    });
  });

  it("forces a missing selected head row back into the rendered range when the current overscan sits below it", async () => {
    const totalItems = 40;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, position: index }),
    );

    mockState.contentDataStoreState.selectedContentId = 10;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalItems * TEXT_ROW_HEIGHT;
    mockState.scrollTop = TEXT_ROW_HEIGHT * 9;
    mockState.initialRenderRange = { start: 15, stop: 19 };
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      setRenderRange({ start, stop });
    };

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />);

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledWith({ index: 9, align: "start", behavior: "auto" });
    });
  });

  it("keeps retrying deterministic row rendering until the missing selected row enters overscan", async () => {
    const totalItems = 40;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, position: index }),
    );

    mockState.contentDataStoreState.selectedContentId = 11;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalItems * TEXT_ROW_HEIGHT;
    mockState.scrollTop = TEXT_ROW_HEIGHT * 9;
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

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />);

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledTimes(2);
    });

    expect(mockState.scrollToRowMock).toHaveBeenNthCalledWith(1, { index: 10, align: "end", behavior: "auto" });
    expect(mockState.scrollToRowMock).toHaveBeenNthCalledWith(2, { index: 10, align: "end", behavior: "auto" });
  });

  it("keeps the last selected row fully visible in long virtualized lists after jumping to the tail", async () => {
    const totalItems = 320;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, position: index }),
    );
    const lastContentId = totalItems;
    const totalHeight = totalItems * TEXT_ROW_HEIGHT;

    mockState.contentDataStoreState.selectedContentId = lastContentId;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalHeight;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.initialRenderRange = { start: 0, stop: 4 };
    mockState.rowRects.set(lastContentId, createDomRect(TEXT_ROW_HEIGHT, TEXT_ROW_HEIGHT + 28));
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index - 1, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      mockState.scrollTop = totalHeight - mockState.clientHeight - 28;
      setRenderRange({ start, stop });
    };

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />);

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
        behavior: "auto",
      });
    });
  });

  it("keeps a lower paged target row fully visible in long virtualized lists", async () => {
    const totalItems = 320;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, position: index }),
    );
    const pageDownTargetContentId = 20;
    const totalHeight = totalItems * TEXT_ROW_HEIGHT;

    mockState.contentDataStoreState.selectedContentId = pageDownTargetContentId;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalHeight;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.initialRenderRange = { start: 0, stop: 4 };
    mockState.onScrollToRow = ({ index, rowCount, setRenderRange }) => {
      const start = Math.max(0, Math.min(index - 1, rowCount - 3));
      const stop = Math.min(rowCount - 1, start + 2);
      mockState.scrollTop = index * TEXT_ROW_HEIGHT - 28;
      setRenderRange({ start, stop });
    };

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />);

    mockState.rowRects.set(pageDownTargetContentId, createDomRect(TEXT_ROW_HEIGHT, TEXT_ROW_HEIGHT + 28));

    await waitFor(() => {
      expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
        index: pageDownTargetContentId - 1,
        align: "auto",
        behavior: "auto",
      });
    });

    await waitFor(() => {
      expect(mockState.scrollToMock).toHaveBeenCalledWith({ top: 931, behavior: "auto" });
    });
  });

  it("uses scroll progress events to finish tail alignment after the row becomes measurable", async () => {
    const totalItems = 320;
    const contents = Array.from({ length: totalItems }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, position: index }),
    );
    const lastContentId = totalItems;
    const totalHeight = totalItems * TEXT_ROW_HEIGHT;

    mockState.contentDataStoreState.selectedContentId = lastContentId;
    mockState.clientHeight = TEXT_ROW_HEIGHT * 2;
    mockState.scrollHeight = totalHeight;
    mockState.containerRect = createDomRect(0, mockState.clientHeight);
    mockState.initialRenderRange = { start: totalItems - 3, stop: totalItems - 1 };

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={mockState.clientHeight} />);

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({ index: totalItems - 1, align: "auto", behavior: "auto" });

    mockState.scrollTop = totalHeight - mockState.clientHeight - 28;
    mockState.rowRects.set(lastContentId, createDomRect(TEXT_ROW_HEIGHT, TEXT_ROW_HEIGHT + 28));

    const scrollElement = mockState.listElement;
    expect(scrollElement).not.toBeNull();
    scrollElement?.dispatchEvent(new Event("scroll"));

    await waitFor(() => {
      expect(mockState.scrollToMock).toHaveBeenCalledWith({
        top: totalHeight - mockState.clientHeight,
        behavior: "auto",
      });
    });
  });
});
