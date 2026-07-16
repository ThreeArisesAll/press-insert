import { describe, expect, it } from "vitest";
import {
  resolveElementSelectionScrollTop,
  resolveSelectionScrollRequest,
} from "../components/ContentList/selectionScroll";

const createRect = (top: number, height: number): DOMRect =>
  ({ x: 0, y: top, top, bottom: top + height, left: 0, right: 240, width: 240, height, toJSON: () => ({}) }) as DOMRect;

const createScrollContainer = ({
  scrollTop,
  clientHeight,
  scrollHeight = 1000,
  top = 0,
}: {
  scrollTop: number;
  clientHeight: number;
  scrollHeight?: number;
  top?: number;
}): HTMLElement =>
  ({
    scrollTop,
    clientHeight,
    scrollHeight,
    getBoundingClientRect: () => createRect(top, clientHeight),
  }) as HTMLElement;

const createRowElement = ({ top, height }: { top: number; height: number }): HTMLElement =>
  ({ getBoundingClientRect: () => createRect(top, height) }) as HTMLElement;

describe("selectionScroll", () => {
  it("skips index-based scrolling when a standard row is already fully visible", () => {
    expect(
      resolveSelectionScrollRequest({
        index: 1,
        insertionOffsets: [0, 49, 98, 147],
        viewportHeight: 98,
        viewportTop: 0,
      }),
    ).toBeNull();
  });

  it("requests center alignment when a standard row is outside the viewport", () => {
    expect(
      resolveSelectionScrollRequest({
        index: 1,
        insertionOffsets: [0, 49, 98, 147],
        viewportHeight: 98,
        viewportTop: 50,
      }),
    ).toEqual({ align: "center" });
  });

  it("requests start alignment when an oversized row starts outside the viewport", () => {
    expect(
      resolveSelectionScrollRequest({
        index: 1,
        insertionOffsets: [0, 140, 261, 310],
        viewportHeight: 98,
        viewportTop: 0,
      }),
    ).toEqual({ align: "start" });
  });

  it("centers a rendered row that is clipped below the viewport", () => {
    const scrollContainer = createScrollContainer({ scrollTop: 0, clientHeight: 98, scrollHeight: 400 });
    const rowElement = createRowElement({ top: 49, height: 74 });

    // rowTop = 49, rowHeight = 74, viewportHeight = 98
    // center = 49 - (98 - 74) / 2 = 49 - 12 = 37
    expect(resolveElementSelectionScrollTop({ rowElement, scrollContainer })).toBe(37);
  });

  it("centers a rendered row that is clipped above the viewport", () => {
    const scrollContainer = createScrollContainer({ scrollTop: 100, clientHeight: 98, scrollHeight: 400 });
    const rowElement = createRowElement({ top: 0, height: 50 });

    // rowTop = 100 + (0 - 0) = 100, rowHeight = 50, viewportHeight = 98
    // viewportTop = 100, rowTop (100) >= viewportTop (100) but rowBottom (150) > viewportBottom (198)? No.
    // Actually: rowTop = 100, rowBottom = 150, viewportTop = 100, viewportBottom = 198
    // rowTop >= viewportTop - 0.5 (99.5) && rowBottom <= viewportBottom + 0.5 (198.5) → fully visible → null
    // Let me adjust: row above viewport
    const scrollContainer2 = createScrollContainer({ scrollTop: 200, clientHeight: 98, scrollHeight: 600 });
    const rowElement2 = createRowElement({ top: 10, height: 50 });

    // rowTop = 200 + (10 - 0) = 210, rowBottom = 260
    // viewportTop = 200, viewportBottom = 298
    // rowTop (210) >= viewportTop - 0.5 (199.5) && rowBottom (260) <= viewportBottom + 0.5 (298.5) → visible → null
    // Need row truly above: row at top=10, but scrollTop much higher
    const scrollContainer3 = createScrollContainer({ scrollTop: 300, clientHeight: 98, scrollHeight: 600 });
    const rowElement3 = createRowElement({ top: 10, height: 50 });

    // rowTop = 300 + 10 = 310, rowBottom = 360
    // viewportTop = 300, viewportBottom = 398
    // Still visible... I need the row rect top to be negative (above container)
    const scrollContainer4 = createScrollContainer({ scrollTop: 300, clientHeight: 98, scrollHeight: 600 });
    const rowElement4 = createRowElement({ top: -50, height: 50 });

    // rowTop = 300 + (-50 - 0) = 250, rowBottom = 300
    // viewportTop = 300, viewportBottom = 398
    // rowBottom (300) <= viewportBottom + 0.5 → but rowTop (250) < viewportTop - 0.5 (299.5) → clipped above
    // center = 250 - (98 - 50) / 2 = 250 - 24 = 226
    expect(resolveElementSelectionScrollTop({ rowElement: rowElement4, scrollContainer: scrollContainer4 })).toBe(226);
  });

  it("keeps oversized rendered rows stable when their start edge is already visible", () => {
    const scrollContainer = createScrollContainer({ scrollTop: 20, clientHeight: 98, scrollHeight: 400 });
    const rowElement = createRowElement({ top: 10, height: 140 });

    expect(resolveElementSelectionScrollTop({ rowElement, scrollContainer })).toBeNull();
  });

  it("clamps the precise correction to the list tail for the final row", () => {
    const scrollContainer = createScrollContainer({ scrollTop: 14600, clientHeight: 98, scrollHeight: 14700 });
    const rowElement = createRowElement({ top: 49, height: 77 });

    // rowTop = 14600 + 49 = 14649, rowHeight = 77, viewportHeight = 98
    // center = 14649 - (98 - 77) / 2 = 14649 - 10.5 = 14638.5
    // maxScrollTop = 14700 - 98 = 14602
    // clamped = min(14638.5, 14602) = 14602
    expect(resolveElementSelectionScrollTop({ rowElement, scrollContainer })).toBe(14602);
  });
});
