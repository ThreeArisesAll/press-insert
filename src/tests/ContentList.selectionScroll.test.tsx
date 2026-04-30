import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { DndContext } from "@dnd-kit/core";
import { ContentList } from "../components/ContentList";
import { DRAG_TEXT_ROW_HEIGHT } from "../components/ContentList/constants";
import type { Content } from "../types";

const mockState = vi.hoisted(() => {
  const scrollToRowMock = vi.fn();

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
    scrollTop: 0,
    clientHeight: 0,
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
    selector ? selector(mockState.contentStoreState) : mockState.contentStoreState
  ),
  useAppStore: vi.fn((selector?: (state: typeof mockState.appStoreState) => unknown) =>
    selector ? selector(mockState.appStoreState) : mockState.appStoreState
  ),
  useModalStore: vi.fn((selector?: (state: typeof mockState.modalStoreState) => unknown) =>
    selector ? selector(mockState.modalStoreState) : mockState.modalStoreState
  ),
  useSelectionStore: vi.fn((selector?: (state: typeof mockState.selectionStoreState) => unknown) =>
    selector ? selector(mockState.selectionStoreState) : mockState.selectionStoreState
  ),
  useContentDragSelectionStore: vi.fn(
    (selector?: (state: typeof mockState.dragSelectionStoreState) => unknown) =>
      selector ? selector(mockState.dragSelectionStoreState) : mockState.dragSelectionStoreState
  ),
  useProjectedDropPlacementStore: vi.fn(
    (selector?: (state: typeof mockState.projectedDropPlacementStoreState) => unknown) =>
      selector
        ? selector(mockState.projectedDropPlacementStoreState)
        : mockState.projectedDropPlacementStoreState
  ),
}));

vi.mock("../components/ScrollEdgeIndicators", () => ({
  TopContentIndicator: () => null,
  MoreContentIndicator: () => null,
}));

vi.mock("../components/ContentList/VirtualizedContentRow", () => ({
  VirtualizedContentRow: ({
    index,
    sortedContents,
  }: {
    index: number;
    sortedContents: Content[];
  }) => {
    const content = sortedContents[index];
    return <div data-content-id={content.id}>{content.text_value ?? String(content.id)}</div>;
  },
}));

vi.mock("react-window", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");

  const List = ({
    listRef,
    rowCount,
    rowComponent: RowComponent,
    rowProps,
    className,
    defaultHeight,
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
  }) => {
    const elementRef = ReactModule.useRef<HTMLDivElement | null>(null);

    ReactModule.useLayoutEffect(() => {
      const element = elementRef.current;
      if (!element || !listRef) {
        return;
      }

      Object.defineProperty(element, "scrollTop", {
        configurable: true,
        get: () => mockState.scrollTop,
        set: (value: number) => {
          mockState.scrollTop = value;
        },
      });

      Object.defineProperty(element, "clientHeight", {
        configurable: true,
        get: () => (mockState.clientHeight > 0 ? mockState.clientHeight : defaultHeight ?? 0),
      });

      listRef.current = {
        get element() {
          return elementRef.current;
        },
        scrollToRow: mockState.scrollToRowMock,
      };

      return () => {
        if (listRef.current?.element === elementRef.current) {
          listRef.current = null;
        }
      };
    }, [defaultHeight, listRef]);

    return (
      <div ref={elementRef} className={className} style={{ height: defaultHeight }}>
        {Array.from({ length: rowCount }, (_, index) => (
          <RowComponent key={index} index={index} style={{}} {...(rowProps ?? {})} />
        ))}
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
  note_image_path: overrides.note_image_path ?? null,
  tags: overrides.tags ?? [],
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? 1,
  updated_at: overrides.updated_at ?? 1,
});

describe("ContentList selected-row auto scroll", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.scrollTop = 0;
    mockState.clientHeight = 0;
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
      </DndContext>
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
      </DndContext>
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
      </DndContext>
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
      </DndContext>
    );

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
      index: 2,
      align: "auto",
      behavior: "smooth",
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
      </DndContext>
    );

    expect(mockState.scrollToRowMock).toHaveBeenCalledWith({
      index: 2,
      align: "start",
      behavior: "smooth",
    });
  });
});
