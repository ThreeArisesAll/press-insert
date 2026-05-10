import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act, fireEvent, screen, waitFor } from "./testUtils";
import { DndContext, useDndMonitor } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import type { DraggableAttributes } from "@dnd-kit/core";
import type { Content } from "../types";
import { ContentList } from "../components/ContentList";
import { useContentStore, useModalStore, useProjectedDropPlacementStore, useSelectionStore } from "../store";

vi.mock("@dnd-kit/sortable", async () => {
  const actual = await vi.importActual<typeof import("@dnd-kit/sortable")>("@dnd-kit/sortable");
  return {
    ...actual,
    useSortable: vi.fn(),
  };
});

let latestMonitorCallbacks: Record<string, ((event: unknown) => void) | undefined> | null = null;

vi.mock("@dnd-kit/core", async () => {
  const actual = await vi.importActual<typeof import("@dnd-kit/core")>("@dnd-kit/core");
  return {
    ...actual,
    useDndMonitor: vi.fn((callbacks) => {
      latestMonitorCallbacks = callbacks as Record<string, ((event: unknown) => void) | undefined>;
    }),
  };
});

function createMockAttributes(): DraggableAttributes {
  return {
    role: "button",
    tabIndex: 0,
    "aria-disabled": false,
    "aria-pressed": undefined,
    "aria-roledescription": "Draggable item",
    "aria-describedby": "dnd-describedby",
  };
}

function createMockSortableReturnValue(isDragging: boolean) {
  return {
    active: null,
    activeIndex: -1,
    attributes: createMockAttributes(),
    data: {
      sortable: {
        containerId: "test-container",
        items: [1, 2, 3],
        index: 0,
      },
    },
    rect: { current: null },
    index: 0,
    newIndex: 0,
    items: [],
    isOver: false,
    isSorting: false,
    isDragging,
    listeners: undefined,
    node: { current: null },
    overIndex: -1,
    over: null,
    setNodeRef: vi.fn(),
    setActivatorNodeRef: vi.fn(),
    setDroppableNodeRef: vi.fn(),
    setDraggableNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
  };
}

function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test content",
    image_path: overrides?.image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

describe("ContentList - simple drag visuals", () => {
  const mockContents: Content[] = [
    createMockContent({ id: 1, position: 0 }),
    createMockContent({ id: 2, position: 1 }),
    createMockContent({ id: 3, position: 2 }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    latestMonitorCallbacks = null;
    useContentStore.setState({ selectedContentId: null });
    useModalStore.getState().closeAllModals();
    useModalStore.setState({ externalDialogOpenCount: 0 });
    useSelectionStore.getState().clearSelection();
    useProjectedDropPlacementStore.getState().clearAllProjectedDropPlacements();

    vi.mocked(useDndMonitor).mockImplementation((callbacks) => {
      latestMonitorCallbacks = callbacks as Record<string, ((event: unknown) => void) | undefined>;
    });
    vi.mocked(useSortable).mockReturnValue(createMockSortableReturnValue(false));
  });

  it("keeps per-item transition disabled for stable dragging", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const draggableItems = document.querySelectorAll("[data-content-id]");
    expect(draggableItems.length).toBeGreaterThan(0);
    draggableItems.forEach((item) => {
      expect((item as HTMLElement).style.transition).toBe("none");
    });
  });

  it("raises virtualized row z-index when AI menu is open", async () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const aiButtons = screen.getAllByRole("button", { name: "AI Actions" });
    expect(aiButtons.length).toBeGreaterThan(0);
    fireEvent.click(aiButtons[0]);

    const firstItem = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement | null;
    expect(firstItem).toBeTruthy();
    const firstRow = firstItem?.parentElement as HTMLElement | null;
    expect(firstRow).toBeTruthy();

    await waitFor(() => {
      expect(firstRow?.style.zIndex).toBe("80");
    });
  });

  it("remounts the virtual list when switching libraries to avoid stale row layout cache", () => {
    const textContents: Content[] = [
      createMockContent({
        id: 1,
        library_id: 1,
        content_type: "text",
        text_value: "Text item",
        position: 0,
      }),
    ];
    const imageContents: Content[] = [
      createMockContent({
        id: 1,
        library_id: 2,
        content_type: "image",
        image_path: "https://example.com/image.png",
        position: 0,
      }),
    ];

    const { rerender } = render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={textContents} libraryId={1} height={360} />
      </DndContext>
    );

    const firstListElement = document.querySelector(
      '[data-testid="draggable-content-list-container"] .scrollbar-hide'
    ) as HTMLElement | null;
    expect(firstListElement).toBeTruthy();

    rerender(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={imageContents} libraryId={2} height={360} />
      </DndContext>
    );

    const secondListElement = document.querySelector(
      '[data-testid="draggable-content-list-container"] .scrollbar-hide'
    ) as HTMLElement | null;
    expect(secondListElement).toBeTruthy();
    expect(secondListElement).not.toBe(firstListElement);
    expect(screen.getByAltText("Image preview")).toBeInTheDocument();
  });

  it("hides active source item, shows drop line only for same-library reorder, and restores on drag end", () => {
    vi.mocked(useSortable).mockImplementation((args: unknown) => {
      const id = String((args as { id?: string | number } | undefined)?.id ?? "");
      return createMockSortableReturnValue(id === "1-1");
    });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );
    const listContainer = screen.getByTestId("draggable-content-list-container");
    expect(listContainer.className).not.toContain("content-hover-suppressed");

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
      });
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "library-2" },
      });
    });

    const activeItem = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    expect(activeItem).toBeTruthy();
    expect(activeItem.style.opacity).toBe("0");
    expect(activeItem.style.pointerEvents).toBe("none");
    expect(listContainer.className).toContain("content-hover-suppressed");
    expect(screen.queryByTestId("drop-line-indicator")).toBeNull();
    expect(screen.queryByTestId("star-group-reorder-block-indicator")).toBeNull();

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "2-1" },
      });
    });

    const dropLineIndicator = screen.getByTestId("drop-line-indicator");
    expect(dropLineIndicator).toBeTruthy();
    expect((dropLineIndicator as HTMLElement).style.top).not.toBe("");
    expect(screen.queryByTestId("star-group-reorder-block-indicator")).toBeNull();

    act(() => {
      latestMonitorCallbacks?.onDragEnd?.({});
    });

    const activeItemAfterEnd = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    expect(activeItemAfterEnd.style.opacity).toBe("");
    expect(activeItemAfterEnd.style.pointerEvents).toBe("");
    expect(listContainer.className).not.toContain("content-hover-suppressed");
    expect(screen.queryByTestId("drop-line-indicator")).toBeNull();
  });

  it("snaps cross-group preview to the boundary and keeps a snapped projected placement", () => {
    const starredBoundaryContents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
      createMockContent({ id: 3, library_id: 1, position: 2, is_starred: false }),
    ];

    vi.mocked(useSortable).mockImplementation((args: unknown) => {
      const id = String((args as { id?: string | number } | undefined)?.id ?? "");
      return createMockSortableReturnValue(id === "3-1");
    });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={starredBoundaryContents} libraryId={1} height={360} />
      </DndContext>
    );

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "3-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
      });
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "3-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "1-1" },
      });
    });

    const blockedDropLine = screen.getByTestId("drop-line-indicator") as HTMLElement;
    expect(blockedDropLine).toBeTruthy();
    expect(blockedDropLine.className).toContain("drop-line-indicator--blocked");
    expect(blockedDropLine.dataset.blocked).toBe("true");
    expect(blockedDropLine.style.top).not.toBe("");
    expect(useProjectedDropPlacementStore.getState().getProjectedDropPlacement(1)).toEqual({
      activeSortableId: "3-1",
      insertionIndex: 1,
    });

    act(() => {
      latestMonitorCallbacks?.onDragEnd?.({});
    });

    expect(screen.queryByTestId("drop-line-indicator")).toBeNull();
  });

  it("hides same-library drop line while Shift is held and restores it after Shift release", () => {
    vi.mocked(useSortable).mockImplementation((args: unknown) => {
      const id = String((args as { id?: string | number } | undefined)?.id ?? "");
      return createMockSortableReturnValue(id === "1-1");
    });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
      });
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "2-1" },
      });
    });

    expect(screen.getByTestId("drop-line-indicator")).toBeTruthy();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    });

    expect(screen.queryByTestId("drop-line-indicator")).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "2-1" },
      });
    });

    expect(screen.getByTestId("drop-line-indicator")).toBeTruthy();
  });

  it("does not suppress content hover for non-content drag events", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const listContainer = screen.getByTestId("draggable-content-list-container");
    expect(listContainer.className).not.toContain("content-hover-suppressed");

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "library-1",
          data: { current: { type: "library", libraryId: 1 } },
        },
      });
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "library-1",
          data: { current: { type: "library", libraryId: 1 } },
        },
        over: { id: "library-2" },
      });
    });

    expect(listContainer.className).not.toContain("content-hover-suppressed");
    expect(screen.queryByTestId("drop-line-indicator")).toBeNull();
  });

  it("keeps drop line visible after scroll when over target row is virtualized out", () => {
    const longContents: Content[] = Array.from({ length: 24 }, (_, index) =>
      createMockContent({ id: index + 1, position: index })
    );

    vi.mocked(useSortable).mockImplementation((args: unknown) => {
      const id = String((args as { id?: string | number } | undefined)?.id ?? "");
      return createMockSortableReturnValue(id === "1-1");
    });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={longContents} libraryId={1} height={360} />
      </DndContext>
    );

    const listContainer = screen.getByTestId("draggable-content-list-container");
    const scrollableList = listContainer.querySelector(".scrollbar-hide") as HTMLElement | null;
    expect(scrollableList).toBeTruthy();
    if (scrollableList) {
      vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 320,
        bottom: 360,
        width: 320,
        height: 360,
        toJSON: () => ({}),
      } as DOMRect);
    }

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        activatorEvent: new MouseEvent("mousedown", { clientY: 180 }),
      });
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 140 },
      });
    });

    const dropLineBeforeScroll = screen.getByTestId("drop-line-indicator") as HTMLElement;
    const beforeTop = dropLineBeforeScroll.style.top;

    const overItem = document.querySelector('[data-sortable-id="2-1"]') as HTMLElement | null;
    expect(overItem).toBeTruthy();
    overItem?.removeAttribute("data-sortable-id");

    act(() => {
      if (scrollableList) {
        scrollableList.scrollTop = 420;
        fireEvent.scroll(scrollableList);
      }
    });

    const dropLineAfterScroll = screen.getByTestId("drop-line-indicator") as HTMLElement;
    expect(dropLineAfterScroll).toBeTruthy();
    expect(dropLineAfterScroll.style.top).toBe(beforeTop);
    const nextTop = Number.parseFloat(dropLineAfterScroll.style.top || "0");
    expect(Number.isFinite(nextTop)).toBe(true);
  });

  it("flips drop line direction when drag pointer reverses in virtual fallback mode", () => {
    const longContents: Content[] = Array.from({ length: 24 }, (_, index) =>
      createMockContent({ id: index + 1, position: index })
    );

    vi.mocked(useSortable).mockImplementation((args: unknown) => {
      const id = String((args as { id?: string | number } | undefined)?.id ?? "");
      return createMockSortableReturnValue(id === "1-1");
    });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={longContents} libraryId={1} height={360} />
      </DndContext>
    );

    const listContainer = screen.getByTestId("draggable-content-list-container");
    const scrollableList = listContainer.querySelector(".scrollbar-hide") as HTMLElement | null;
    expect(scrollableList).toBeTruthy();
    if (scrollableList) {
      vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 320,
        bottom: 360,
        width: 320,
        height: 360,
        toJSON: () => ({}),
      } as DOMRect);
    }

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        activatorEvent: new MouseEvent("mousedown", { clientY: 180 }),
      });
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 120 },
      });
    });

    const overItem = document.querySelector('[data-sortable-id="2-1"]') as HTMLElement | null;
    expect(overItem).toBeTruthy();
    overItem?.removeAttribute("data-sortable-id");

    const dropLineAfterFirstPlacement = screen.getByTestId("drop-line-indicator") as HTMLElement;
    const firstTop = dropLineAfterFirstPlacement.style.top;

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: -150 },
      });
    });

    const dropLineAfterReverse = screen.getByTestId("drop-line-indicator") as HTMLElement;
    expect(dropLineAfterReverse.style.top).not.toBe(firstTop);
  });

  it("restores active source item after drag cancel", () => {
    vi.mocked(useSortable).mockImplementation((args: unknown) => {
      const id = String((args as { id?: string | number } | undefined)?.id ?? "");
      return createMockSortableReturnValue(id === "1-1");
    });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );
    const listContainer = screen.getByTestId("draggable-content-list-container");

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
      });
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1-1",
          data: { current: { type: "content", libraryId: 1 } },
        },
        over: { id: "2-1" },
      });
    });

    const activeItem = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    expect(activeItem.style.opacity).toBe("0");
    expect(listContainer.className).toContain("content-hover-suppressed");
    expect(screen.getByTestId("drop-line-indicator")).toBeTruthy();

    act(() => {
      latestMonitorCallbacks?.onDragCancel?.({});
    });

    const activeItemAfterCancel = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    expect(activeItemAfterCancel.style.opacity).toBe("");
    expect(listContainer.className).not.toContain("content-hover-suppressed");
    expect(screen.queryByTestId("drop-line-indicator")).toBeNull();
  });

  it("deselects when clicking an already selected content item", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const firstItem = document.querySelector('[data-content-id="1"]') as HTMLElement;
    expect(firstItem).toBeTruthy();

    fireEvent.click(firstItem);
    expect(useContentStore.getState().selectedContentId).toBe(1);

    const firstItemAfterSelect = document.querySelector('[data-content-id="1"]') as HTMLElement;
    fireEvent.click(firstItemAfterSelect);
    expect(useContentStore.getState().selectedContentId).toBeNull();
  });

  it("clears selection and focus when clicking blank area in list", () => {
    useContentStore.setState({ selectedContentId: 1 });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const focusTarget = document.createElement("button");
    document.body.appendChild(focusTarget);
    focusTarget.focus();
    expect(document.activeElement).toBe(focusTarget);

    const listContainer = screen.getByTestId("draggable-content-list-container");
    fireEvent.mouseDown(listContainer);

    expect(useContentStore.getState().selectedContentId).toBeNull();
    expect(document.activeElement).not.toBe(focusTarget);
    focusTarget.remove();
  });

  it("navigates with ArrowDown and wraps from last back to first", () => {
    useContentStore.setState({ selectedContentId: null });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const firstArrowDown = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(firstArrowDown);
    });
    expect(useContentStore.getState().selectedContentId).toBe(1);

    const secondArrowDown = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(secondArrowDown);
    });
    expect(useContentStore.getState().selectedContentId).toBe(2);

    const thirdArrowDown = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(thirdArrowDown);
    });
    expect(useContentStore.getState().selectedContentId).toBe(3);

    const wrapArrowDown = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(wrapArrowDown);
    });
    expect(useContentStore.getState().selectedContentId).toBe(1);
  });

  it("wraps from first to last on ArrowUp", () => {
    useContentStore.setState({ selectedContentId: 1 });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const event = new KeyboardEvent("keydown", {
      key: "ArrowUp",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(useContentStore.getState().selectedContentId).toBe(3);
  });

  it("does not navigate with ArrowDown when any modal is open", () => {
    useContentStore.setState({ selectedContentId: 2 });
    useSelectionStore.setState({ selectedContentIds: [2], selectionScope: "content-list" });
    useModalStore.setState({ isCreateContentModalOpen: true });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const event = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(useContentStore.getState().selectedContentId).toBe(2);
  });

  it("does not navigate when ArrowDown comes from an editable target", () => {
    useContentStore.setState({ selectedContentId: 2 });
    useSelectionStore.setState({ selectedContentIds: [2], selectionScope: "content-list" });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={mockContents} libraryId={1} height={360} />
      </DndContext>
    );

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    act(() => {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    });

    expect(useContentStore.getState().selectedContentId).toBe(2);
    input.remove();
  });
});
