import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, fireEvent, screen } from "@testing-library/react";
import { DndContext, useDndMonitor } from "@dnd-kit/core";
import { LibraryList, type Library as LibraryListItem } from "../components/LibraryList";
import { useProjectedLibraryReorderStore } from "../store";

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

describe("LibraryList drag cancel cleanup", () => {
  const libraries: LibraryListItem[] = [
    { id: "1", name: "Source", contentCount: 10 },
    { id: "2", name: "Target", contentCount: 8 },
    { id: "3", name: "Other", contentCount: 6 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    latestMonitorCallbacks = null;
    useProjectedLibraryReorderStore.getState().clearProjectedLibraryReorderPlacement();
    vi.mocked(useDndMonitor).mockImplementation((callbacks) => {
      latestMonitorCallbacks = callbacks as Record<string, ((event: unknown) => void) | undefined>;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const mockLibraryStripGeometry = (container: HTMLElement) => {
    const strip = container.querySelector(".overflow-x-auto") as HTMLDivElement;
    const viewport = strip.parentElement as HTMLDivElement;
    const sourceItem = container.querySelector('[data-library-item="1"]')
      ?.parentElement as HTMLDivElement;
    const targetItem = container.querySelector('[data-library-item="2"]')
      ?.parentElement as HTMLDivElement;
    const otherItem = container.querySelector('[data-library-item="3"]')
      ?.parentElement as HTMLDivElement;

    expect(strip).toBeTruthy();
    expect(viewport).toBeTruthy();
    expect(sourceItem).toBeTruthy();
    expect(targetItem).toBeTruthy();
    expect(otherItem).toBeTruthy();

    Object.defineProperty(viewport, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 20,
          y: 0,
          left: 20,
          top: 0,
          right: 320,
          bottom: 40,
          width: 300,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    Object.defineProperty(sourceItem, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 20,
          y: 0,
          left: 20,
          top: 0,
          right: 90,
          bottom: 40,
          width: 70,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    Object.defineProperty(targetItem, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 102,
          y: 0,
          left: 102,
          top: 0,
          right: 182,
          bottom: 40,
          width: 80,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    Object.defineProperty(otherItem, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 194,
          y: 0,
          left: 194,
          top: 0,
          right: 284,
          bottom: 40,
          width: 90,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });
  };

  it("highlights only hovered target library and clears on drag cancel", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    expect(latestMonitorCallbacks?.onDragStart).toBeDefined();
    expect(latestMonitorCallbacks?.onDragCancel).toBeDefined();

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          data: {
            current: {
              type: "content",
              libraryId: 1,
            },
          },
        },
      });
    });

    const targetZoneAfterStart = document.querySelector('[data-library-zone="2"]');
    const otherZoneAfterStart = document.querySelector('[data-library-zone="3"]');
    expect(targetZoneAfterStart?.className).not.toContain("droppable-zone--can-drop");
    expect(otherZoneAfterStart?.className).not.toContain("droppable-zone--can-drop");

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          data: {
            current: {
              type: "content",
              libraryId: 1,
            },
          },
        },
        over: {
          id: "library-2",
        },
      });
    });

    const targetZoneAfterMove = document.querySelector('[data-library-zone="2"]');
    const otherZoneAfterMove = document.querySelector('[data-library-zone="3"]');
    expect(targetZoneAfterMove?.className).toContain("droppable-zone--can-drop");
    expect(otherZoneAfterMove?.className).not.toContain("droppable-zone--can-drop");

    act(() => {
      latestMonitorCallbacks?.onDragCancel?.({});
    });

    const targetZoneAfterCancel = document.querySelector('[data-library-zone="2"]');
    expect(targetZoneAfterCancel?.className).not.toContain("droppable-zone--can-drop");
  });

  it("shows a gradient drop line for library reordering and clears it on cancel", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    mockLibraryStripGeometry(container);

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1",
          data: {
            current: {
              type: "library",
            },
          },
        },
      });
    });

    expect(screen.queryByTestId("library-drop-line-indicator")).toBeNull();

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: null,
              translated: {
                left: 150,
                right: 210,
              },
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        over: null,
        delta: {
          x: 0,
          y: 0,
        },
      });
    });

    const dropLine = screen.getByTestId("library-drop-line-indicator");
    expect(dropLine).toBeTruthy();
    expect(dropLine.className).toContain("library-drop-line-indicator");
    expect(dropLine).toHaveStyle({ left: "168px" });

    act(() => {
      latestMonitorCallbacks?.onDragCancel?.({});
    });

    expect(screen.queryByTestId("library-drop-line-indicator")).toBeNull();
  });

  it("uses the raw pointer X when the dragged tab is clamped at the strip edge", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector(".overflow-x-auto") as HTMLDivElement;
    const viewport = strip.parentElement as HTMLDivElement;
    const sourceItem = container.querySelector('[data-library-item="1"]')
      ?.parentElement as HTMLDivElement;
    const targetItem = container.querySelector('[data-library-item="2"]')
      ?.parentElement as HTMLDivElement;
    const otherItem = container.querySelector('[data-library-item="3"]')
      ?.parentElement as HTMLDivElement;

    Object.defineProperty(strip, "scrollWidth", {
      configurable: true,
      value: 264,
    });
    Object.defineProperty(strip, "clientWidth", {
      configurable: true,
      value: 264,
    });

    Object.defineProperty(viewport, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 20,
          y: 0,
          left: 20,
          top: 0,
          right: 284,
          bottom: 40,
          width: 264,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    Object.defineProperty(sourceItem, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 20,
          y: 0,
          left: 20,
          top: 0,
          right: 120,
          bottom: 40,
          width: 100,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    Object.defineProperty(targetItem, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 132,
          y: 0,
          left: 132,
          top: 0,
          right: 212,
          bottom: 40,
          width: 80,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    Object.defineProperty(otherItem, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 226,
          y: 0,
          left: 226,
          top: 0,
          right: 284,
          bottom: 40,
          width: 58,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: {
                left: 20,
                right: 120,
              },
              translated: null,
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        activatorEvent: new MouseEvent("mousedown", {
          clientX: 70,
          clientY: 20,
        }),
      });
    });

    fireEvent.mouseMove(window, {
      clientX: 330,
      clientY: 20,
    });

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: {
                left: 20,
                right: 120,
              },
              translated: {
                left: 184,
                right: 284,
              },
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        activatorEvent: new MouseEvent("mousedown", {
          clientX: 70,
          clientY: 20,
        }),
        over: null,
        delta: {
          x: 164,
          y: 0,
        },
      });
    });

    expect(
      useProjectedLibraryReorderStore.getState().getProjectedLibraryReorderPlacement()
    ).toEqual({
      activeLibraryId: "1",
      insertionIndex: 3,
    });
    expect(screen.getByTestId("library-drop-line-indicator")).toHaveStyle({ left: "264px" });
  });

  it("preserves the dragged tab center when the pointer starts off-center", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    mockLibraryStripGeometry(container);

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: {
                left: 20,
                right: 90,
              },
              translated: null,
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        activatorEvent: new MouseEvent("mousedown", {
          clientX: 25,
          clientY: 20,
        }),
      });
    });

    fireEvent.mouseMove(window, {
      clientX: 125,
      clientY: 20,
    });

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: {
                left: 20,
                right: 90,
              },
              translated: {
                left: 120,
                right: 190,
              },
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        activatorEvent: new MouseEvent("mousedown", {
          clientX: 25,
          clientY: 20,
        }),
        over: null,
        delta: {
          x: 100,
          y: 0,
        },
      });
    });

    expect(
      useProjectedLibraryReorderStore.getState().getProjectedLibraryReorderPlacement()
    ).toEqual({
      activeLibraryId: "1",
      insertionIndex: 2,
    });
    expect(screen.getByTestId("library-drop-line-indicator")).toHaveStyle({ left: "168px" });
  });

  it("keeps advancing library reorder projection for keyboard drags", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    mockLibraryStripGeometry(container);

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: {
                left: 20,
                right: 90,
              },
              translated: null,
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        activatorEvent: new KeyboardEvent("keydown", {
          key: " ",
        }),
      });
    });

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: {
                left: 20,
                right: 90,
              },
              translated: {
                left: 214,
                right: 284,
              },
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        activatorEvent: new KeyboardEvent("keydown", {
          key: "ArrowRight",
        }),
        over: null,
        delta: {
          x: 194,
          y: 0,
        },
      });
    });

    expect(
      useProjectedLibraryReorderStore.getState().getProjectedLibraryReorderPlacement()
    ).toEqual({
      activeLibraryId: "1",
      insertionIndex: 3,
    });
    expect(screen.getByTestId("library-drop-line-indicator")).toHaveStyle({ left: "264px" });
  });

  it("keeps the drop line hidden until the drag crosses the hovered library midpoint", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    mockLibraryStripGeometry(container);

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "1",
          rect: {
            current: {
              initial: null,
              translated: {
                left: 90,
                right: 150,
              },
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        over: {
          id: "2",
          rect: {
            left: 102,
            right: 182,
          },
        },
        delta: {
          x: 0,
          y: 0,
        },
      });
    });

    expect(screen.queryByTestId("library-drop-line-indicator")).toBeNull();
  });

  it("disables hover background styling on other libraries while reordering libraries", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const targetLibraryItemBeforeDrag = document.querySelector(
      '[data-library-item="2"]'
    ) as HTMLDivElement | null;
    const otherLibraryItemBeforeDrag = document.querySelector(
      '[data-library-item="3"]'
    ) as HTMLDivElement | null;

    expect(targetLibraryItemBeforeDrag?.className).toContain("hover:text-primary");
    expect(otherLibraryItemBeforeDrag?.className).toContain("hover:text-primary");

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1",
          data: {
            current: {
              type: "library",
            },
          },
        },
      });
    });

    const targetLibraryItemDuringDrag = document.querySelector(
      '[data-library-item="2"]'
    ) as HTMLDivElement | null;
    const otherLibraryItemDuringDrag = document.querySelector(
      '[data-library-item="3"]'
    ) as HTMLDivElement | null;

    expect(targetLibraryItemDuringDrag?.className).not.toContain("hover:text-primary");
    expect(otherLibraryItemDuringDrag?.className).not.toContain("hover:text-primary");

    act(() => {
      latestMonitorCallbacks?.onDragCancel?.({});
    });

    const targetLibraryItemAfterCancel = document.querySelector(
      '[data-library-item="2"]'
    ) as HTMLDivElement | null;
    const otherLibraryItemAfterCancel = document.querySelector(
      '[data-library-item="3"]'
    ) as HTMLDivElement | null;

    expect(targetLibraryItemAfterCancel?.className).toContain("hover:text-primary");
    expect(otherLibraryItemAfterCancel?.className).toContain("hover:text-primary");
  });

  it("flips the library drop line to the midpoint of the target gap when dragging backward", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    mockLibraryStripGeometry(container);

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          id: "3",
          rect: {
            current: {
              initial: null,
              translated: {
                left: 60,
                right: 120,
              },
            },
          },
          data: {
            current: {
              type: "library",
            },
          },
        },
        over: null,
        delta: {
          x: 0,
          y: 0,
        },
      });
    });

    expect(screen.getByTestId("library-drop-line-indicator")).toHaveStyle({ left: "76px" });
  });

  it("keeps library tab strip vertical overflow hidden during drag", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector(".overflow-x-auto");
    expect(strip?.className).toContain("overflow-y-hidden");
    expect(strip?.className).toContain("scrollbar-hide");
  });

  it("maps mouse wheel to horizontal scrolling without requiring shift", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector(".overflow-x-auto") as HTMLDivElement;
    expect(strip).toBeTruthy();

    Object.defineProperty(strip, "scrollWidth", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(strip, "clientWidth", {
      configurable: true,
      value: 200,
    });

    let currentScrollLeft = 0;
    Object.defineProperty(strip, "scrollLeft", {
      configurable: true,
      get: () => currentScrollLeft,
      set: (value: number) => {
        currentScrollLeft = value;
      },
    });

    const wheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 120,
    });

    strip.dispatchEvent(wheelEvent);
    fireEvent.wheel(strip, { deltaY: 0, deltaX: 40 });

    expect(currentScrollLeft).toBe(160);
    expect(wheelEvent.defaultPrevented).toBe(true);
  });

  it("shows edge fades only when strip overflows and updates with scroll position", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector(".overflow-x-auto") as HTMLDivElement;
    expect(strip).toBeTruthy();

    Object.defineProperty(strip, "scrollWidth", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(strip, "clientWidth", {
      configurable: true,
      value: 200,
    });

    let currentScrollLeft = 0;
    Object.defineProperty(strip, "scrollLeft", {
      configurable: true,
      get: () => currentScrollLeft,
      set: (value: number) => {
        currentScrollLeft = value;
      },
    });

    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain("black 0px");
    expect(strip.style.maskImage).toContain("transparent 100%");

    currentScrollLeft = 120;
    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain("transparent 0px");
    expect(strip.style.maskImage).toContain("black calc(100% - 32px)");

    currentScrollLeft = 400;
    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain("transparent 0px");
    expect(strip.style.maskImage).toContain("black 100%");
  });

  it("keeps edge fades hidden when strip does not overflow", () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector(".overflow-x-auto") as HTMLDivElement;

    Object.defineProperty(strip, "scrollWidth", {
      configurable: true,
      value: 200,
    });
    Object.defineProperty(strip, "clientWidth", {
      configurable: true,
      value: 200,
    });
    Object.defineProperty(strip, "scrollLeft", {
      configurable: true,
      value: 0,
      writable: true,
    });

    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toBeFalsy();
  });

  it("auto-scrolls the library strip during Shift-held content drag", () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        rafCallbacks.push(callback);
        return rafCallbacks.length;
      })
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector(".overflow-x-auto") as HTMLDivElement;
    expect(strip).toBeTruthy();

    Object.defineProperty(strip, "scrollWidth", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(strip, "clientWidth", {
      configurable: true,
      value: 200,
    });
    Object.defineProperty(strip, "getBoundingClientRect", {
      configurable: true,
      value: () =>
        ({
          x: 20,
          y: 0,
          left: 20,
          top: 0,
          right: 220,
          bottom: 40,
          width: 200,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect),
    });

    let currentScrollLeft = 100;
    Object.defineProperty(strip, "scrollLeft", {
      configurable: true,
      get: () => currentScrollLeft,
      set: (value: number) => {
        currentScrollLeft = value;
      },
    });

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          id: "1-1",
          data: {
            current: {
              type: "content",
              libraryId: 1,
            },
          },
        },
        activatorEvent: new MouseEvent("mousedown", {
          clientX: 214,
          clientY: 20,
        }),
      });
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    });

    expect(rafCallbacks.length).toBeGreaterThan(0);

    act(() => {
      for (let frame = 0; frame < 5 && currentScrollLeft === 100; frame += 1) {
        rafCallbacks.shift()?.(16);
      }
    });

    expect(currentScrollLeft).toBeGreaterThan(100);
  });

  it("blurs focused library item on ArrowDown when keydown target is the library item", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const selectedLibraryItem = document.querySelector('[data-library-item="1"]') as HTMLElement;
    expect(selectedLibraryItem).toBeTruthy();

    selectedLibraryItem.focus();
    expect(document.activeElement).toBe(selectedLibraryItem);

    fireEvent.keyDown(selectedLibraryItem, { key: "ArrowDown" });
    expect(document.activeElement).not.toBe(selectedLibraryItem);
  });

  it("blurs focused library item on ArrowUp when keydown target is window", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const selectedLibraryItem = document.querySelector('[data-library-item="1"]') as HTMLElement;
    expect(selectedLibraryItem).toBeTruthy();

    selectedLibraryItem.focus();
    expect(document.activeElement).toBe(selectedLibraryItem);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });

    expect(document.activeElement).not.toBe(selectedLibraryItem);
  });

  it("keeps library item focus on non-updown keys", () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const selectedLibraryItem = document.querySelector('[data-library-item="1"]') as HTMLElement;
    expect(selectedLibraryItem).toBeTruthy();

    selectedLibraryItem.focus();
    expect(document.activeElement).toBe(selectedLibraryItem);

    fireEvent.keyDown(selectedLibraryItem, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(selectedLibraryItem);
  });

  it("keeps Enter as selection and does not start library reorder visuals", () => {
    const onSelectLibrary = vi.fn();

    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={onSelectLibrary}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const selectedLibraryItem = document.querySelector('[data-library-item="1"]') as HTMLElement;
    expect(selectedLibraryItem).toBeTruthy();

    selectedLibraryItem.focus();
    fireEvent.keyDown(selectedLibraryItem, { key: "Enter" });

    expect(onSelectLibrary).toHaveBeenCalledWith("1");
    expect(onSelectLibrary).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("library-drop-line-indicator")).toBeNull();
    expect(
      useProjectedLibraryReorderStore.getState().getProjectedLibraryReorderPlacement()
    ).toBeNull();
  });
});
