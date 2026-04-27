import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { LibraryDndContext } from "../components/LibraryDndContext";
import type { Content, Library } from "../types";
import {
  useProjectedDropPlacementStore,
  useProjectedLibraryReorderStore,
  useSelectionStore,
} from "../store";
import { pointerWithin, rectIntersection } from "@dnd-kit/core";

let capturedCollisionDetection: ((args: any) => any) | null = null;
let capturedSensors: any = null;
let capturedOnDragEnd: ((event: any) => Promise<void> | void) | null = null;

vi.mock("@dnd-kit/core", async () => {
  const actual = await vi.importActual<typeof import("@dnd-kit/core")>("@dnd-kit/core");
  return {
    ...actual,
    DndContext: ({ children, collisionDetection, sensors, onDragEnd }: any) => {
      capturedCollisionDetection = collisionDetection;
      capturedSensors = sensors;
      capturedOnDragEnd = onDragEnd;
      return <div data-testid="dnd-context">{children}</div>;
    },
    DragOverlay: ({ children }: any) => <div data-testid="drag-overlay">{children}</div>,
    pointerWithin: vi.fn(() => [{ id: "10-1" }, { id: "library-2" }]),
    rectIntersection: vi.fn(() => []),
  };
});

function createMockLibrary(overrides?: Partial<Library>): Library {
  return {
    id: overrides?.id ?? 1,
    name: overrides?.name ?? "Test Library",
    library_type: overrides?.library_type ?? "custom",
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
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

describe("LibraryDndContext - Large List Behavior", () => {
  beforeEach(() => {
    capturedCollisionDetection = null;
    capturedSensors = null;
    capturedOnDragEnd = null;
    vi.clearAllMocks();
    useSelectionStore.getState().clearSelection();
    useProjectedDropPlacementStore.getState().clearAllProjectedDropPlacements();
    useProjectedLibraryReorderStore.getState().clearProjectedLibraryReorderPlacement();
  });

  it("should keep content-level collision in large libraries (no library-only fallback)", () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Custom" }),
    ];
    const largeContents: Content[] = Array.from({ length: 220 }, (_, index) =>
      createMockContent({
        id: index + 1,
        library_id: 1,
        position: index,
        text_value: `Content ${index + 1}`,
      })
    );

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={largeContents}
        onMoveContent={vi.fn()}
        onReorderContent={vi.fn()}
      >
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(screen.getByTestId("children")).toBeInTheDocument();
    expect(capturedCollisionDetection).toBeTypeOf("function");

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "1-1",
        data: { current: { type: "content" } },
      },
      pointerCoordinates: { x: 100, y: 100 },
      droppableRects: new Map(),
    });

    expect(pointerWithin).toHaveBeenCalled();
    expect(collisions?.[0]?.id).toBe("10-1");
  });

  it("should keep the last library as drop target when pointer moves past the right edge", () => {
    vi.mocked(pointerWithin).mockReturnValue([]);
    vi.mocked(rectIntersection).mockReturnValue([]);

    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Work" }),
      createMockLibrary({ id: 3, name: "Personal" }),
    ];

    render(
      <LibraryDndContext libraries={libraries} contents={[]} onMoveContent={vi.fn()}>
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(capturedCollisionDetection).toBeTypeOf("function");

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "2",
        data: { current: { type: "library" } },
      },
      pointerCoordinates: { x: 420, y: 20 },
      droppableRects: new Map([
        [
          "1",
          {
            left: 0,
            right: 100,
            top: 0,
            bottom: 40,
          },
        ],
        [
          "2",
          {
            left: 110,
            right: 210,
            top: 0,
            bottom: 40,
          },
        ],
        [
          "3",
          {
            left: 220,
            right: 320,
            top: 0,
            bottom: 40,
          },
        ],
      ]),
      droppableContainers: [],
      collisionRect: {
        left: 360,
        right: 420,
        top: 0,
        bottom: 40,
      },
    });

    expect(collisions?.[0]?.id).toBe("3");
  });

  it("should ignore active-library self collisions and still resolve the rightmost library", () => {
    vi.mocked(pointerWithin).mockReturnValue([{ id: "2" }]);
    vi.mocked(rectIntersection).mockReturnValue([]);

    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Work" }),
      createMockLibrary({ id: 3, name: "Personal" }),
    ];

    render(
      <LibraryDndContext libraries={libraries} contents={[]} onMoveContent={vi.fn()}>
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "2",
        data: { current: { type: "library" } },
      },
      pointerCoordinates: { x: 420, y: 20 },
      droppableRects: new Map([
        ["2", { left: 110, right: 210, top: 0, bottom: 40 }],
        ["3", { left: 220, right: 320, top: 0, bottom: 40 }],
      ]),
      droppableContainers: [],
      collisionRect: {
        left: 360,
        right: 420,
        top: 0,
        bottom: 40,
      },
    });

    expect(collisions?.[0]?.id).toBe("3");
  });

  it("should prefer rect content targets over pointer library target for same-library gap drags", () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Custom" }),
    ];
    const largeContents: Content[] = Array.from({ length: 220 }, (_, index) =>
      createMockContent({
        id: index + 1,
        library_id: 1,
        position: index,
      })
    );

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={largeContents}
        onMoveContent={vi.fn()}
        onReorderContent={vi.fn()}
      >
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(capturedCollisionDetection).toBeTypeOf("function");

    vi.mocked(pointerWithin).mockReturnValueOnce([{ id: "library-1" }] as any);
    vi.mocked(rectIntersection).mockReturnValueOnce([{ id: "2-1" }] as any);

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "1-1",
        data: { current: { type: "content" } },
      },
      pointerCoordinates: { x: 100, y: 100 },
      droppableRects: new Map(),
    });

    expect(collisions?.[0]?.id).toBe("2-1");
  });

  it("should keep library fallback for cross-library content drags", () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Custom" }),
    ];

    render(
      <LibraryDndContext libraries={libraries} contents={[]} onMoveContent={vi.fn()}>
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(capturedCollisionDetection).toBeTypeOf("function");

    vi.mocked(pointerWithin).mockReturnValueOnce([{ id: "library-2" }] as any);
    vi.mocked(rectIntersection).mockReturnValueOnce([] as any);

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "1-1",
        data: { current: { type: "content" } },
      },
      pointerCoordinates: { x: 100, y: 100 },
      droppableRects: new Map(),
    });

    expect(collisions?.[0]?.id).toBe("library-2");
  });

  it("should preserve cross-library pointer intent even when rect intersects source content", () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Custom" }),
    ];

    render(
      <LibraryDndContext libraries={libraries} contents={[]} onMoveContent={vi.fn()}>
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(capturedCollisionDetection).toBeTypeOf("function");

    // Pointer indicates user is over destination library tab.
    vi.mocked(pointerWithin).mockReturnValueOnce([{ id: "library-2" }] as any);
    // Drag rect still overlaps source-library content rows near the boundary.
    vi.mocked(rectIntersection).mockReturnValueOnce([{ id: "2-1" }] as any);

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "1-1",
        data: { current: { type: "content" } },
      },
      pointerCoordinates: { x: 100, y: 100 },
      droppableRects: new Map(),
    });

    expect(collisions?.[0]?.id).toBe("library-2");
  });

  it("should preserve cross-library pointer intent for raw sortable library ids", () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Custom" }),
    ];

    render(
      <LibraryDndContext libraries={libraries} contents={[]} onMoveContent={vi.fn()}>
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(capturedCollisionDetection).toBeTypeOf("function");

    // Pointer indicates the sortable library tab item rather than the outer droppable wrapper.
    vi.mocked(pointerWithin).mockReturnValueOnce([{ id: "2" }] as any);
    // Drag rect still overlaps source-library content rows near the boundary.
    vi.mocked(rectIntersection).mockReturnValueOnce([{ id: "2-1" }] as any);

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "1-1",
        data: { current: { type: "content" } },
      },
      pointerCoordinates: { x: 100, y: 100 },
      droppableRects: new Map(),
    });

    expect(collisions?.[0]?.id).toBe("2");
  });

  it("should prioritize cross-library library targets while Shift is held", () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Clipboard History", library_type: "clipboard" }),
      createMockLibrary({ id: 2, name: "Custom" }),
    ];
    const largeContents: Content[] = Array.from({ length: 220 }, (_, index) =>
      createMockContent({
        id: index + 1,
        library_id: 1,
        position: index,
      })
    );

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={largeContents}
        onMoveContent={vi.fn()}
        onReorderContent={vi.fn()}
      >
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(capturedCollisionDetection).toBeTypeOf("function");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    });

    vi.mocked(pointerWithin).mockReturnValueOnce([{ id: "10-1" }, { id: "library-2" }] as any);
    vi.mocked(rectIntersection).mockReturnValueOnce([{ id: "10-1" }] as any);

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "1-1",
        data: { current: { type: "content" } },
      },
      pointerCoordinates: { x: 100, y: 100 },
      droppableRects: new Map(),
    });

    expect(collisions?.[0]?.id).toBe("library-2");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    });
  });

  it("should fall back to the nearest explicit library target while Shift is held", () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Source" }),
      createMockLibrary({ id: 2, name: "Target" }),
    ];

    render(
      <LibraryDndContext libraries={libraries} contents={[]} onMoveContent={vi.fn()}>
        <div data-testid="children">Children</div>
      </LibraryDndContext>
    );

    expect(capturedCollisionDetection).toBeTypeOf("function");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    });

    vi.mocked(pointerWithin).mockReturnValueOnce([] as any);
    vi.mocked(rectIntersection).mockReturnValueOnce([] as any);

    const collisions = capturedCollisionDetection?.({
      active: {
        id: "1-1",
        data: { current: { type: "content" } },
      },
      pointerCoordinates: { x: 240, y: 40 },
      droppableRects: new Map([
        ["library-1", { left: 0, right: 180, top: 0, bottom: 80, width: 180, height: 80 }],
        ["library-2", { left: 200, right: 380, top: 0, bottom: 80, width: 180, height: 80 }],
        ["99-2", { left: 210, right: 260, top: 0, bottom: 80, width: 50, height: 80 }],
      ]),
    });

    expect(collisions?.[0]?.id).toBe("library-2");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    });
  });

  it("should keep pointer, touch, and keyboard sensors enabled for large libraries", () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const largeContents: Content[] = Array.from({ length: 220 }, (_, index) =>
      createMockContent({
        id: index + 1,
        library_id: 1,
        position: index,
      })
    );

    render(
      <LibraryDndContext libraries={libraries} contents={largeContents} onMoveContent={vi.fn()}>
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(Array.isArray(capturedSensors)).toBe(true);
    expect(capturedSensors.length).toBe(3);
  });

  it("should snap non-starred content to the top of its group when crossing into starred content", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
      createMockContent({ id: 3, library_id: 1, position: 2, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "3-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "1-1",
        },
      });
    });

    expect(onReorderContent).toHaveBeenCalledTimes(1);
    const updatedContents = onReorderContent.mock.calls[0][1];
    expect(updatedContents.map((content: Content) => content.id)).toEqual([1, 3, 2]);
    rafSpy.mockRestore();
  });

  it("should use snapped projected placement when over target is missing after crossing groups", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
      createMockContent({ id: 3, library_id: 1, position: 2, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    useProjectedDropPlacementStore.getState().setProjectedDropPlacement(1, {
      activeSortableId: "3-1",
      insertionIndex: 1,
    });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "3-1",
          data: { current: { type: "content" } },
        },
        over: null,
      });
    });

    expect(onReorderContent).toHaveBeenCalledTimes(1);
    const updatedContents = onReorderContent.mock.calls[0][1];
    expect(updatedContents.map((content: Content) => content.id)).toEqual([1, 3, 2]);
    rafSpy.mockRestore();
  });

  it("should snap starred content to the bottom of its group when crossing into normal content", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: true }),
      createMockContent({ id: 3, library_id: 1, position: 2, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "1-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "3-1",
        },
      });
    });

    expect(onReorderContent).toHaveBeenCalledTimes(1);
    const updatedContents = onReorderContent.mock.calls[0][1];
    expect(updatedContents.map((content: Content) => content.id)).toEqual([2, 1, 3]);
    rafSpy.mockRestore();
  });

  it("should still allow same-library reorder within the same star group", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: false }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "2-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "1-1",
        },
      });
    });

    expect(onReorderContent).toHaveBeenCalledTimes(1);
    rafSpy.mockRestore();
  });

  it("should temporarily disable same-library reorder while Shift is pressed", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: false }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    });

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "2-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "1-1",
        },
      });
    });

    expect(onReorderContent).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    });

    rafSpy.mockRestore();
  });

  it("should keep cross-library move enabled while Shift is pressed", async () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Source" }),
      createMockLibrary({ id: 2, name: "Target" }),
    ];
    const contents: Content[] = [createMockContent({ id: 1, library_id: 1, position: 0 })];
    const onMoveContent = vi.fn();

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={onMoveContent}
        onReorderContent={vi.fn()}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    });

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "1-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "library-2",
        },
      });
    });

    expect(onMoveContent).toHaveBeenCalledTimes(1);
    expect(onMoveContent).toHaveBeenCalledWith([1], 1, 2);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    });
  });

  it("should reorder a same-library multi-selection as one visual block", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: false }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
      createMockContent({ id: 3, library_id: 1, position: 2, is_starred: false }),
      createMockContent({ id: 4, library_id: 1, position: 3, is_starred: false }),
      createMockContent({ id: 5, library_id: 1, position: 4, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    useSelectionStore.setState({
      selectedContentIds: [3, 1],
      selectionScope: "content-list",
    });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "3-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "5-1",
        },
      });
    });

    expect(onReorderContent).toHaveBeenCalledTimes(1);
    const updatedContents = onReorderContent.mock.calls[0][1];
    expect(updatedContents.map((content: Content) => content.id)).toEqual([2, 4, 5, 1, 3]);
    rafSpy.mockRestore();
  });

  it("should fall back to single-item reorder when a multi-selection spans star groups", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: true }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: true }),
      createMockContent({ id: 3, library_id: 1, position: 2, is_starred: false }),
      createMockContent({ id: 4, library_id: 1, position: 3, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    useSelectionStore.setState({
      selectedContentIds: [1, 3],
      selectionScope: "content-list",
    });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "3-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "4-1",
        },
      });
    });

    expect(onReorderContent).toHaveBeenCalledTimes(1);
    const updatedContents = onReorderContent.mock.calls[0][1];
    expect(updatedContents.map((content: Content) => content.id)).toEqual([1, 2, 4, 3]);
    rafSpy.mockRestore();
  });

  it("should resolve destination library from composite over id while Shift is pressed", async () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Source" }),
      createMockLibrary({ id: 2, name: "Target" }),
    ];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0 }),
      createMockContent({ id: 99, library_id: 2, position: 0 }),
    ];
    const onMoveContent = vi.fn();

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={onMoveContent}
        onReorderContent={vi.fn()}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    });

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "1-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "99-2",
        },
      });
    });

    expect(onMoveContent).toHaveBeenCalledTimes(1);
    expect(onMoveContent).toHaveBeenCalledWith([1], 1, 2);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    });
  });

  it("should drag the full ordered content-list selection across libraries", async () => {
    const libraries: Library[] = [
      createMockLibrary({ id: 1, name: "Source" }),
      createMockLibrary({ id: 2, name: "Target" }),
    ];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0 }),
      createMockContent({ id: 2, library_id: 1, position: 1 }),
      createMockContent({ id: 3, library_id: 1, position: 2 }),
    ];
    const onMoveContent = vi.fn();

    useSelectionStore.setState({
      selectedContentIds: [1, 2, 3],
      selectionScope: "content-list",
    });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={onMoveContent}
        onReorderContent={vi.fn()}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "2-1",
          data: { current: { type: "content" } },
        },
        over: {
          id: "library-2",
        },
      });
    });

    expect(onMoveContent).toHaveBeenCalledTimes(1);
    expect(onMoveContent).toHaveBeenCalledWith([1, 2, 3], 1, 2);
  });

  it("should use projected placement when over target is missing", async () => {
    const libraries: Library[] = [createMockLibrary({ id: 1 })];
    const contents: Content[] = [
      createMockContent({ id: 1, library_id: 1, position: 0, is_starred: false }),
      createMockContent({ id: 2, library_id: 1, position: 1, is_starred: false }),
    ];
    const onReorderContent = vi.fn();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      });

    useProjectedDropPlacementStore.getState().setProjectedDropPlacement(1, {
      activeSortableId: "2-1",
      insertionIndex: 0,
    });

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={contents}
        onMoveContent={vi.fn()}
        onReorderContent={onReorderContent}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "2-1",
          data: { current: { type: "content" } },
        },
        over: null,
      });
    });

    expect(onReorderContent).toHaveBeenCalledTimes(1);
    const updatedContents = onReorderContent.mock.calls[0][1];
    expect(updatedContents.map((content: Content) => content.id)).toEqual([2, 1]);
    rafSpy.mockRestore();
  });

  it("should reorder libraries using projected geometry placement", async () => {
    const libraries: Library[] = [
      createMockLibrary({
        id: 1,
        name: "Clipboard History",
        library_type: "clipboard",
        position: 0,
      }),
      createMockLibrary({ id: 2, name: "Work", position: 1 }),
      createMockLibrary({ id: 3, name: "Personal", position: 2 }),
    ];
    const onReorderLibraries = vi.fn();

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={[]}
        onMoveContent={vi.fn()}
        onReorderLibraries={onReorderLibraries}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");
    useProjectedLibraryReorderStore.getState().setProjectedLibraryReorderPlacement({
      activeLibraryId: "2",
      insertionIndex: 2,
    });

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "2",
          data: { current: { type: "library" } },
        },
        over: null,
      });
    });

    expect(onReorderLibraries).toHaveBeenCalledTimes(1);
    const reorderedLibraries = onReorderLibraries.mock.calls[0][0] as Library[];
    expect(reorderedLibraries.map((library) => library.id)).toEqual([1, 3, 2]);
  });

  it("should not reorder libraries when dropped on the leading half of the next library", async () => {
    const libraries: Library[] = [
      createMockLibrary({
        id: 1,
        name: "Clipboard History",
        library_type: "clipboard",
        position: 0,
      }),
      createMockLibrary({ id: 2, name: "Work", position: 1 }),
      createMockLibrary({ id: 3, name: "Personal", position: 2 }),
    ];
    const onReorderLibraries = vi.fn();

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={[]}
        onMoveContent={vi.fn()}
        onReorderLibraries={onReorderLibraries}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");
    useProjectedLibraryReorderStore.getState().setProjectedLibraryReorderPlacement({
      activeLibraryId: "2",
      insertionIndex: 1,
    });

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "2",
          data: { current: { type: "library" } },
        },
        over: null,
      });
    });

    expect(onReorderLibraries).not.toHaveBeenCalled();
  });

  it("should reorder to the end using the last valid library target when drop loses over", async () => {
    const libraries: Library[] = [
      createMockLibrary({
        id: 1,
        name: "Clipboard History",
        library_type: "clipboard",
        position: 0,
      }),
      createMockLibrary({ id: 2, name: "Work", position: 1 }),
      createMockLibrary({ id: 3, name: "Personal", position: 2 }),
    ];
    const onReorderLibraries = vi.fn();

    render(
      <LibraryDndContext
        libraries={libraries}
        contents={[]}
        onMoveContent={vi.fn()}
        onReorderLibraries={onReorderLibraries}
      >
        <div>Children</div>
      </LibraryDndContext>
    );

    expect(capturedOnDragEnd).toBeTypeOf("function");
    useProjectedLibraryReorderStore.getState().setProjectedLibraryReorderPlacement({
      activeLibraryId: "2",
      insertionIndex: 2,
    });

    await act(async () => {
      await capturedOnDragEnd?.({
        active: {
          id: "2",
          data: { current: { type: "library" } },
        },
        over: null,
      });
    });

    expect(onReorderLibraries).toHaveBeenCalledTimes(1);
    const reorderedLibraries = onReorderLibraries.mock.calls[0][0] as Library[];
    expect(reorderedLibraries.map((library) => library.id)).toEqual([1, 3, 2]);
  });
});
