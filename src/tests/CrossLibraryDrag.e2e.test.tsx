import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import { DndContext, useDndMonitor } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import type { DraggableAttributes } from "@dnd-kit/core";
import { LibraryList, type Library as LibraryListItem } from "../components/LibraryList";
import { ContentList } from "../components/ContentList";
import { useContentDragSelectionStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import type { Content } from "../types";

type MonitorCallbacks = Record<string, ((event: unknown) => void) | undefined>;

let monitorCallbackRegistry: MonitorCallbacks[] = [];

vi.mock("@dnd-kit/core", async () => {
  const actual = await vi.importActual<typeof import("@dnd-kit/core")>("@dnd-kit/core");
  return {
    ...actual,
    useDndMonitor: vi.fn((callbacks) => {
      monitorCallbackRegistry.push(callbacks as MonitorCallbacks);
    }),
  };
});

vi.mock("@dnd-kit/sortable", async () => {
  const actual = await vi.importActual<typeof import("@dnd-kit/sortable")>("@dnd-kit/sortable");
  return {
    ...actual,
    useSortable: vi.fn(),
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
        items: [],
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

function emitDragLifecycleEvent(eventName: keyof MonitorCallbacks, payload: unknown) {
  act(() => {
    monitorCallbackRegistry.forEach((callbacks) => {
      callbacks[eventName]?.(payload);
    });
  });
}

describe("Cross-library drag E2E regression", () => {
  const libraries: LibraryListItem[] = [
    { id: "1", name: "Source", contentCount: 10 },
    { id: "2", name: "Target", contentCount: 8 },
    { id: "3", name: "Other", contentCount: 6 },
  ];

  const sourceLibraryContents: Content[] = [
    createMockContent({ id: 1, library_id: 1, position: 0, text_value: "First item" }),
    createMockContent({ id: 2, library_id: 1, position: 1, text_value: "Second item" }),
    createMockContent({ id: 3, library_id: 1, position: 2, text_value: "Third item" }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    monitorCallbackRegistry = [];
    useSelectionStore.getState().clearSelection();
    useContentDragSelectionStore.getState().clearDrag();
    vi.mocked(useDndMonitor).mockImplementation((callbacks) => {
      monitorCallbackRegistry.push(callbacks as MonitorCallbacks);
    });
    vi.mocked(useSortable).mockImplementation((args: unknown) => {
      const id = String((args as { id?: string | number } | undefined)?.id ?? "");
      return createMockSortableReturnValue(id === "1-1");
    });
  });

  it("keeps cross-library drag visuals stable when cursor enters library list area", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
        <ContentList contents={sourceLibraryContents} libraryId={1} height={360} />
      </DndContext>
    );

    const libraryStrip = container.querySelector(".overflow-x-auto") as HTMLElement;
    expect(libraryStrip).toBeTruthy();
    expect(libraryStrip.className).toContain("overflow-y-hidden");

    emitDragLifecycleEvent("onDragStart", {
      active: {
        id: "1-1",
        data: { current: { type: "content", libraryId: 1 } },
      },
    });

    emitDragLifecycleEvent("onDragMove", {
      active: {
        id: "1-1",
        data: { current: { type: "content", libraryId: 1 } },
      },
      over: { id: "library-2" },
    });

    const sourceItem = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    const sourceZone = document.querySelector('[data-library-zone="1"]');
    const targetZone = document.querySelector('[data-library-zone="2"]');
    const otherZone = document.querySelector('[data-library-zone="3"]');

    expect(sourceItem).toBeTruthy();
    expect(sourceItem.style.opacity).toBe("0");
    expect(sourceItem.style.pointerEvents).toBe("none");
    expect(targetZone?.className).toContain("droppable-zone--can-drop");
    expect(sourceZone?.className).not.toContain("droppable-zone--can-drop");
    expect(otherZone?.className).not.toContain("droppable-zone--can-drop");
    expect(targetZone?.className).not.toContain("p-1");
    expect(targetZone?.className).not.toContain("-m-1");
    expect(libraryStrip.className).toContain("overflow-y-hidden");
    expect(document.querySelector('[data-testid="drop-line-indicator"]')).toBeNull();

    emitDragLifecycleEvent("onDragMove", {
      active: {
        id: "1-1",
        data: { current: { type: "content", libraryId: 1 } },
      },
      over: { id: "library-3" },
    });

    const targetZoneAfterSwitch = document.querySelector('[data-library-zone="2"]');
    const otherZoneAfterSwitch = document.querySelector('[data-library-zone="3"]');
    expect(targetZoneAfterSwitch?.className).not.toContain("droppable-zone--can-drop");
    expect(otherZoneAfterSwitch?.className).toContain("droppable-zone--can-drop");

    emitDragLifecycleEvent("onDragMove", {
      active: {
        id: "1-1",
        data: { current: { type: "content", libraryId: 1 } },
      },
      over: { id: "2-1" },
    });

    const sourceItemWhileDragging = document.querySelector(
      '[data-sortable-id="1-1"]'
    ) as HTMLElement;
    expect(sourceItemWhileDragging.style.opacity).toBe("0");
    expect(document.querySelector('[data-testid="drop-line-indicator"]')).toBeTruthy();

    emitDragLifecycleEvent("onDragEnd", {});
    const sourceItemAfterEnd = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    expect(sourceItemAfterEnd.style.opacity).toBe("");
    expect(sourceItemAfterEnd.style.pointerEvents).toBe("");
    expect(document.querySelector('[data-testid="drop-line-indicator"]')).toBeNull();
  });

  it("hides every selected item as soon as a multi-selection drag starts", () => {
    useSelectionStore.setState({
      selectedContentIds: [1, 2],
      selectionScope: "content-list",
    });

    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
        <ContentList contents={sourceLibraryContents} libraryId={1} height={360} />
      </DndContext>
    );

    emitDragLifecycleEvent("onDragStart", {
      active: {
        id: "1-1",
        data: { current: { type: "content", libraryId: 1 } },
      },
    });

    act(() => {
      useContentDragSelectionStore.getState().beginDrag(1, [1, 2]);
    });

    const firstSelectedItem = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    const secondSelectedItem = document.querySelector('[data-sortable-id="2-1"]') as HTMLElement;
    const unselectedItem = document.querySelector('[data-sortable-id="3-1"]') as HTMLElement;

    expect(firstSelectedItem.style.opacity).toBe("0");
    expect(firstSelectedItem.style.pointerEvents).toBe("none");
    expect(firstSelectedItem.dataset.dragSelectionActive).toBe("true");
    expect(secondSelectedItem.style.opacity).toBe("0");
    expect(secondSelectedItem.style.pointerEvents).toBe("none");
    expect(secondSelectedItem.dataset.dragSelectionActive).toBe("true");
    expect(unselectedItem.style.opacity).toBe("");
    expect(unselectedItem.style.pointerEvents).toBe("");
    expect(unselectedItem.dataset.dragSelectionActive).toBe("false");

    emitDragLifecycleEvent("onDragEnd", {});
    act(() => {
      useContentDragSelectionStore.getState().clearDrag();
    });

    expect(firstSelectedItem.style.opacity).toBe("");
    expect(secondSelectedItem.style.opacity).toBe("");
    expect(firstSelectedItem.dataset.dragSelectionActive).toBe("false");
    expect(secondSelectedItem.dataset.dragSelectionActive).toBe("false");
  });

  it("does not hide extra rows for a single-item drag", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
        <ContentList contents={sourceLibraryContents} libraryId={1} height={360} />
      </DndContext>
    );

    emitDragLifecycleEvent("onDragStart", {
      active: {
        id: "1-1",
        data: { current: { type: "content", libraryId: 1 } },
      },
    });

    emitDragLifecycleEvent("onDragMove", {
      active: {
        id: "1-1",
        data: { current: { type: "content", libraryId: 1 } },
      },
      over: { id: "2-1" },
    });

    const firstItem = document.querySelector('[data-sortable-id="1-1"]') as HTMLElement;
    const secondItem = document.querySelector('[data-sortable-id="2-1"]') as HTMLElement;

    expect(firstItem.style.opacity).toBe("0");
    expect(secondItem.style.opacity).toBe("");
    expect(secondItem.style.pointerEvents).toBe("");
    expect(secondItem.dataset.dragSelectionActive).toBe("false");
  });
});
