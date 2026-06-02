import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act, screen, waitFor } from "./testUtils";
import { DndContext, useDndMonitor } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import type { DraggableAttributes } from "@dnd-kit/core";
import type { Content } from "../types";
import { ContentList } from "../components/ContentList";
import { useContentStore, useModalStore, useProjectedDropPlacementStore, useSelectionStore } from "../store";

vi.mock("@dnd-kit/sortable", async () => {
  const actual = await vi.importActual<typeof import("@dnd-kit/sortable")>("@dnd-kit/sortable");
  return { ...actual, useSortable: vi.fn() };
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
    data: { sortable: { containerId: "test-container", items: [1, 2, 3], index: 0 } },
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

type Counters = { offsetHeight: number; rectReads: number; scrollTo: number; dispatchScroll: number };

function installCounters(scrollableList: HTMLElement): Counters {
  const counters: Counters = { offsetHeight: 0, rectReads: 0, scrollTo: 0, dispatchScroll: 0 };
  Object.defineProperty(scrollableList, "offsetHeight", {
    configurable: true,
    get() {
      counters.offsetHeight += 1;
      return 360;
    },
  });
  Object.defineProperty(scrollableList, "scrollHeight", { configurable: true, get: () => 4000 });
  Object.defineProperty(scrollableList, "clientHeight", { configurable: true, get: () => 720 });
  const realGetBoundingClientRect = scrollableList.getBoundingClientRect.bind(scrollableList);
  vi.spyOn(scrollableList, "getBoundingClientRect").mockImplementation(() => {
    counters.rectReads += 1;
    return realGetBoundingClientRect();
  });
  vi.spyOn(scrollableList, "scrollTo").mockImplementation((...args: unknown[]) => {
    counters.scrollTo += 1;
    if (args.length === 1 && typeof args[0] === "object" && args[0] !== null) {
      const opts = args[0] as { top?: number; left?: number };
      if (typeof opts.top === "number") {
        (scrollableList as HTMLElement).scrollTop = opts.top;
      }
      if (typeof opts.left === "number") {
        (scrollableList as HTMLElement).scrollLeft = opts.left;
      }
    }
  });
  const realDispatch = scrollableList.dispatchEvent.bind(scrollableList);
  vi.spyOn(scrollableList, "dispatchEvent").mockImplementation((event: Event) => {
    if (event.type === "scroll") counters.dispatchScroll += 1;
    return realDispatch(event);
  });
  return counters;
}

describe("ContentList - reverse auto-scroll on macOS WebKit", () => {
  const longContents: Content[] = Array.from({ length: 24 }, (_, index) =>
    createMockContent({ id: index + 1, position: index }),
  );

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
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

  function mountList() {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList contents={longContents} libraryId={1} height={360} />
      </DndContext>,
    );
    const listContainer = screen.getByTestId("draggable-content-list-container");
    const scrollableList = listContainer.querySelector(".scrollbar-hide") as HTMLElement | null;
    if (!scrollableList) {
      throw new Error("scrollable list not found");
    }
    return { listContainer, scrollableList };
  }

  function startDrag() {
    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        activatorEvent: new MouseEvent("mousedown", { clientY: 180 }),
      });
    });
  }

  it("forces a layout flush by reading offsetHeight right after writing scrollTop", () => {
    const { scrollableList } = mountList();
    const counters = installCounters(scrollableList);
    vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 720,
      width: 320,
      height: 720,
      toJSON: () => ({}),
    } as DOMRect);

    startDrag();
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });

    expect(counters.offsetHeight).toBeGreaterThan(0);
    expect(counters.scrollTo).toBeGreaterThan(0);
  });

  it("uses scrollTo() rather than writing scrollTop directly while auto-scrolling", () => {
    const { scrollableList } = mountList();
    const counters = installCounters(scrollableList);
    vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 720,
      width: 320,
      height: 720,
      toJSON: () => ({}),
    } as DOMRect);

    const writes: number[] = [];
    Object.defineProperty(scrollableList, "scrollTop", {
      configurable: true,
      get: () => writes[writes.length - 1] ?? 0,
      set: (value: number) => {
        writes.push(value);
      },
    });

    startDrag();
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });

    expect(counters.scrollTo).toBeGreaterThan(0);
  });

  it("dispatches a synthetic scroll event after auto-scroll so the virtual list can sync", async () => {
    const { scrollableList } = mountList();
    const counters = installCounters(scrollableList);
    vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 720,
      width: 320,
      height: 720,
      toJSON: () => ({}),
    } as DOMRect);

    startDrag();
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });

    await waitFor(() => {
      expect(counters.dispatchScroll).toBeGreaterThan(0);
    });
  });

  it("re-reads the rect after writing scrollTop so the drop line uses the post-write layout", () => {
    const { scrollableList } = mountList();
    const counters = installCounters(scrollableList);
    // First read returns the pre-scroll rect, every read after that returns
    // the post-scroll rect. The implementation must call the getter more
    // than once when an auto-scroll write actually happens.
    const spy = vi.spyOn(scrollableList, "getBoundingClientRect");
    spy.mockReturnValueOnce({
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
    spy.mockImplementation(() => {
      counters.rectReads += 1;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 320,
        bottom: 720,
        width: 320,
        height: 720,
        toJSON: () => ({}),
      } as DOMRect;
    });

    startDrag();
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });

    expect(counters.rectReads).toBeGreaterThanOrEqual(2);
  });

  it("applies a smaller step on the first frame after auto-scroll direction reversal", () => {
    const { scrollableList } = mountList();
    const counters = installCounters(scrollableList);
    vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 720,
      width: 320,
      height: 720,
      toJSON: () => ({}),
    } as DOMRect);

    const writes: number[] = [];
    Object.defineProperty(scrollableList, "scrollTop", {
      configurable: true,
      get: () => writes[writes.length - 1] ?? 0,
      set: (value: number) => {
        writes.push(value);
      },
    });

    startDrag();
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 0 }),
        delta: { x: 0, y: -180 },
      });
    });

    const deltas: number[] = [];
    for (let i = 1; i < writes.length; i += 1) {
      deltas.push(writes[i]! - writes[i - 1]!);
    }
    const reversal = deltas.find((d) => d < 0);
    if (reversal !== undefined) {
      expect(Math.abs(reversal)).toBeLessThanOrEqual(8);
    } else {
      expect(deltas.some((d) => d < 0)).toBe(true);
    }
  });

  it("corrects scrollTop drift by writing back the intended value when the DOM has diverged", () => {
    const { scrollableList } = mountList();
    const counters = installCounters(scrollableList);
    vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 720,
      width: 320,
      height: 720,
      toJSON: () => ({}),
    } as DOMRect);

    const MAX_SCROLL = 200;
    let internalScrollTop = 0;
    const writes: number[] = [];
    Object.defineProperty(scrollableList, "scrollTop", {
      configurable: true,
      get: () => internalScrollTop,
      set: (value: number) => {
        const clamped = Math.min(value, MAX_SCROLL);
        writes.push(clamped);
        internalScrollTop = clamped;
      },
    });

    startDrag();
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });

    const intendedBeforeDrift = writes[writes.length - 1] ?? 0;
    internalScrollTop = intendedBeforeDrift + 5;

    act(() => {
      scrollableList.dispatchEvent(new Event("scroll"));
    });

    const correctionWrites = writes.filter((w) => w === intendedBeforeDrift);
    expect(correctionWrites.length).toBeGreaterThanOrEqual(2);
  });

  it("applies direction cooldown dampening even when auto-scroll was stuck at the edge boundary", () => {
    const { scrollableList } = mountList();
    installCounters(scrollableList);
    vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 720,
      width: 320,
      height: 720,
      toJSON: () => ({}),
    } as DOMRect);

    const MAX_SCROLL = 10;
    Object.defineProperty(scrollableList, "scrollHeight", { configurable: true, get: () => 730 });
    Object.defineProperty(scrollableList, "clientHeight", { configurable: true, get: () => 720 });

    let internalScrollTop = 0;
    const writes: number[] = [];
    Object.defineProperty(scrollableList, "scrollTop", {
      configurable: true,
      get: () => internalScrollTop,
      set: (value: number) => {
        const clamped = Math.max(0, Math.min(value, MAX_SCROLL));
        writes.push(clamped);
        internalScrollTop = clamped;
      },
    });

    startDrag();

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });

    expect(internalScrollTop).toBe(MAX_SCROLL);

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 0 }),
        delta: { x: 0, y: -180 },
      });
    });

    const deltas: number[] = [];
    for (let i = 1; i < writes.length; i += 1) {
      deltas.push(writes[i]! - writes[i - 1]!);
    }
    const firstNegative = deltas.find((d) => d < 0);
    expect(firstNegative).toBeDefined();
    expect(Math.abs(firstNegative!)).toBeLessThanOrEqual(8);
  });

  it("uses the intended scrollTop as the computation base instead of the drifted DOM value", () => {
    const { scrollableList } = mountList();
    const counters = installCounters(scrollableList);
    vi.spyOn(scrollableList, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 320,
      bottom: 720,
      width: 320,
      height: 720,
      toJSON: () => ({}),
    } as DOMRect);

    const MAX_SCROLL = 200;
    let internalScrollTop = 0;
    const writes: number[] = [];
    Object.defineProperty(scrollableList, "scrollTop", {
      configurable: true,
      get: () => internalScrollTop,
      set: (value: number) => {
        const clamped = Math.min(value, MAX_SCROLL);
        writes.push(clamped);
        internalScrollTop = clamped;
      },
    });

    startDrag();
    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: { id: "1-1", data: { current: { type: "content", libraryId: 1 } } },
        over: { id: "2-1" },
        activatorEvent: new MouseEvent("mousemove", { clientY: 180 }),
        delta: { x: 0, y: 600 },
      });
    });

    const intendedAfterFirstScroll = writes[writes.length - 1] ?? 0;
    internalScrollTop = intendedAfterFirstScroll + 10;

    act(() => {
      scrollableList.dispatchEvent(new Event("scroll"));
    });

    const lastWrite = writes[writes.length - 1] ?? 0;
    expect(lastWrite).toBeLessThan(internalScrollTop + 22);
    expect(lastWrite).toBeGreaterThan(intendedAfterFirstScroll - 22);
  });
});
