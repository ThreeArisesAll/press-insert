import { describe, expect, it } from "vitest";
import {
  getDraggedCenterX,
  getPointerClientXFromActivatorEvent,
  getPointerClientYFromActivatorEvent,
  resolveLibraryInsertionIndex,
  getLibraryAutoScrollDelta,
  resolveLibraryInsertionIndexFromDraggedCenter,
} from "../utils/libraryReorder";

function mockDOMRect(overrides: Partial<DOMRect> = {}): DOMRect {
  return Object.assign(
    {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      toJSON: () => ({}),
    },
    overrides,
  );
}

describe("libraryReorder", () => {
  describe("getDraggedCenterX", () => {
    it("returns center of translated rect when available", () => {
      expect(
        getDraggedCenterX({
          initial: null,
          translated: { left: 100, right: 200, top: 0, bottom: 0, width: 100, height: 100 },
        }),
      ).toBe(150);
    });

    it("returns center of initial rect + delta when translated not available", () => {
      expect(
        getDraggedCenterX(
          {
            initial: { left: 100, right: 200, top: 0, bottom: 0, width: 100, height: 100 },
            translated: null,
          },
          50,
        ),
      ).toBe(200);
    });

    it("returns null when both initial and translated rects are null", () => {
      expect(getDraggedCenterX(null)).toBeNull();
      expect(getDraggedCenterX(undefined)).toBeNull();
      expect(getDraggedCenterX({ initial: null, translated: null })).toBeNull();
    });
  });

  describe("getPointerClientXFromActivatorEvent", () => {
    it("returns null when event is null or undefined", () => {
      expect(getPointerClientXFromActivatorEvent(null)).toBeNull();
      expect(getPointerClientXFromActivatorEvent(undefined)).toBeNull();
    });

    it("returns x coordinate from event when available", () => {
      const mockEvent = {
        type: "mousedown",
        clientX: 123,
        clientY: 456,
      } as unknown as Event;
      expect(getPointerClientXFromActivatorEvent(mockEvent)).toBe(123);
    });
  });

  describe("getPointerClientYFromActivatorEvent", () => {
    it("returns null when event is null or undefined", () => {
      expect(getPointerClientYFromActivatorEvent(null)).toBeNull();
      expect(getPointerClientYFromActivatorEvent(undefined)).toBeNull();
    });

    it("returns y coordinate from event when available", () => {
      const mockEvent = {
        type: "mousedown",
        clientX: 123,
        clientY: 456,
      } as unknown as Event;
      expect(getPointerClientYFromActivatorEvent(mockEvent)).toBe(456);
    });
  });

  describe("resolveLibraryInsertionIndex", () => {
    it("returns fallback index when dragCenterX or overRect is null", () => {
      expect(
        resolveLibraryInsertionIndex({
          activeIndex: 0,
          overIndex: 2,
          itemCount: 5,
          dragCenterX: null,
          overRect: null,
        }),
      ).toBe(2);

      expect(
        resolveLibraryInsertionIndex({
          activeIndex: 3,
          overIndex: 1,
          itemCount: 5,
          dragCenterX: null,
          overRect: null,
        }),
      ).toBe(1);
    });

    it("returns insertion index based on midpoint when dragCenterX is left of midpoint", () => {
      expect(
        resolveLibraryInsertionIndex({
          activeIndex: 0,
          overIndex: 2,
          itemCount: 5,
          dragCenterX: 140,
          overRect: { left: 100, right: 200 },
        }),
      ).toBe(2);
    });

    it("returns insertion index based on midpoint when dragCenterX is right of midpoint", () => {
      expect(
        resolveLibraryInsertionIndex({
          activeIndex: 0,
          overIndex: 2,
          itemCount: 5,
          dragCenterX: 160,
          overRect: { left: 100, right: 200 },
        }),
      ).toBe(3);
    });

    it("clamps index between 0 and itemCount", () => {
      expect(
        resolveLibraryInsertionIndex({
          activeIndex: 0,
          overIndex: 0,
          itemCount: 5,
          dragCenterX: 0,
          overRect: { left: 0, right: 100 },
        }),
      ).toBe(0);

      expect(
        resolveLibraryInsertionIndex({
          activeIndex: 3,
          overIndex: 5,
          itemCount: 5,
          dragCenterX: 1000,
          overRect: { left: 0, right: 100 },
        }),
      ).toBe(5);
    });
  });

  describe("getLibraryAutoScrollDelta", () => {
    it("returns 0 when dragCenterX is null or container is invalid", () => {
      expect(
        getLibraryAutoScrollDelta(
          null,
          mockDOMRect({ left: 0, right: 1000, width: 1000, height: 800 }),
        ),
      ).toBe(0);
      expect(getLibraryAutoScrollDelta(500, mockDOMRect({ width: 0 }))).toBe(0);
    });

    it("returns negative delta when near left edge", () => {
      expect(
        getLibraryAutoScrollDelta(
          20,
          mockDOMRect({ left: 0, right: 500, width: 500, height: 800 }),
        ),
      ).toBeLessThan(0);
    });

    it("returns positive delta when near right edge", () => {
      expect(
        getLibraryAutoScrollDelta(
          480,
          mockDOMRect({ left: 0, right: 500, width: 500, height: 800 }),
        ),
      ).toBeGreaterThan(0);
    });

    it("returns 0 when in the middle", () => {
      expect(
        getLibraryAutoScrollDelta(
          250,
          mockDOMRect({ left: 0, right: 500, width: 500, height: 800 }),
        ),
      ).toBe(0);
    });
  });

  describe("resolveLibraryInsertionIndexFromDraggedCenter", () => {
    it("returns null when dragCenterX is null", () => {
      expect(
        resolveLibraryInsertionIndexFromDraggedCenter({
          activeLibraryId: "lib-1",
          dragCenterX: null,
          orderedLibraryIds: ["lib-1", "lib-2", "lib-3"],
          getItemRect: () => ({ left: 0, right: 100 }),
        }),
      ).toBeNull();
    });

    it("returns null when active library not in list", () => {
      expect(
        resolveLibraryInsertionIndexFromDraggedCenter({
          activeLibraryId: "lib-404",
          dragCenterX: 150,
          orderedLibraryIds: ["lib-1", "lib-2", "lib-3"],
          getItemRect: () => ({ left: 0, right: 100 }),
        }),
      ).toBeNull();
    });

    it("returns correct insertion index when dragging to left of other libraries", () => {
      expect(
        resolveLibraryInsertionIndexFromDraggedCenter({
          activeLibraryId: "lib-2",
          dragCenterX: 30,
          orderedLibraryIds: ["lib-1", "lib-2", "lib-3"],
          getItemRect: (id) => {
            switch (id) {
              case "lib-1":
                return { left: 0, right: 100 };
              case "lib-3":
                return { left: 200, right: 300 };
              default:
                return null;
            }
          },
        }),
      ).toBe(0);
    });

    it("returns correct insertion index when dragging to right of other libraries", () => {
      expect(
        resolveLibraryInsertionIndexFromDraggedCenter({
          activeLibraryId: "lib-1",
          dragCenterX: 250,
          orderedLibraryIds: ["lib-1", "lib-2", "lib-3"],
          getItemRect: (id) => {
            switch (id) {
              case "lib-2":
                return { left: 100, right: 200 };
              case "lib-3":
                return { left: 200, right: 300 };
              default:
                return null;
            }
          },
        }),
      ).toBe(2);
    });
  });
});
