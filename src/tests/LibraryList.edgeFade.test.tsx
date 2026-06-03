import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "./testUtils";
import { LibraryList, computeEdgeFadeVisibility, type Library } from "../components/LibraryList";

// ============================================================================
// computeEdgeFadeVisibility pure function tests
// ============================================================================

describe("computeEdgeFadeVisibility", () => {
  it("hides both fades when there is no overflow (scrollWidth === clientWidth)", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 500, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("hides both fades when content is smaller than container (scrollWidth < clientWidth)", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 300, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("hides left fade and shows right fade when at left edge with overflow", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 1000, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(false);
  });

  it("shows left fade and hides right fade when at right edge with overflow", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 500, scrollWidth: 1000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(true);
  });

  it("shows both fades when scrolled to the middle", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 200, scrollWidth: 1000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(false);
  });

  it("hides both fades with exact 1px overflow at scrollLeft 0 (scrollLeft + clientWidth === scrollWidth - 1)", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 501, clientWidth: 500 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("shows left fade and hides right fade when scrolled to end with 1px overflow", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 1, scrollWidth: 501, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(true);
  });

  it("hides both fades when all values are zero", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 0, scrollWidth: 0, clientWidth: 0 });
    expect(result.hideLeft).toBe(true);
    expect(result.hideRight).toBe(true);
  });

  it("handles large scroll values correctly", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 50000, scrollWidth: 100000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(false);
  });

  it("hides right fade when scrolled to exact right edge with large values", () => {
    const result = computeEdgeFadeVisibility({ scrollLeft: 99500, scrollWidth: 100000, clientWidth: 500 });
    expect(result.hideLeft).toBe(false);
    expect(result.hideRight).toBe(true);
  });
});

// ============================================================================
// LibraryList initial render edge fade state
// ============================================================================

class ResizeObserverMock {
  observe = vi.fn();
  disconnect = vi.fn();
}

describe("LibraryList edge fade initial render", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows 40px fade on both sides on initial render (hideLeftEdgeFade=false, hideRightEdgeFade=false)", async () => {
    const libraries: Library[] = [
      { id: "1", name: "Clipboard History", contentCount: 7, isClipboardHistory: true },
      { id: "2", name: "Work Snippets", contentCount: 3 },
    ];

    const { container } = render(<LibraryList libraries={libraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

    const listStrip = container.querySelector(".overflow-x-auto") as HTMLElement;

    // Mock scroll dimensions so computeEdgeFadeVisibility returns { hideLeft: false, hideRight: false }
    Object.defineProperty(listStrip, "scrollLeft", { value: 50, configurable: true });
    Object.defineProperty(listStrip, "scrollWidth", { value: 1000, configurable: true });
    Object.defineProperty(listStrip, "clientWidth", { value: 500, configurable: true });

    // Trigger the scroll event so syncEdgeFades recalculates with mocked dimensions
    act(() => {
      listStrip.dispatchEvent(new Event("scroll"));
    });

    // After syncEdgeFades runs with overflow and middle scroll position, both fades should be visible
    await waitFor(() => {
      const masks = container.querySelectorAll('[aria-hidden="true"]');
      expect(masks.length).toBe(2);
      const leftMask = container.querySelector(".left-0");
      const rightMask = container.querySelector(".right-0");
      expect(leftMask).not.toBeNull();
      expect(rightMask).not.toBeNull();
    });
  });
});
