import { describe, expect, it } from "vitest";
import {
  resolveElementSelectionScrollTop,
  resolveSelectionScrollRequest,
} from "../components/ContentList/selectionScroll";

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
  } as DOMRect);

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
  } as HTMLElement);

const createRowElement = ({ top, height }: { top: number; height: number }): HTMLElement =>
  ({
    getBoundingClientRect: () => createRect(top, height),
  } as HTMLElement);

describe("selectionScroll", () => {
  it("skips index-based scrolling when a standard row is already fully visible", () => {
    expect(
      resolveSelectionScrollRequest({
        index: 1,
        insertionOffsets: [0, 49, 98, 147],
        viewportHeight: 98,
        viewportTop: 0,
      })
    ).toBeNull();
  });

  it("requests start alignment when an oversized row starts outside the viewport", () => {
    expect(
      resolveSelectionScrollRequest({
        index: 1,
        insertionOffsets: [0, 140, 261, 310],
        viewportHeight: 98,
        viewportTop: 0,
      })
    ).toEqual({
      align: "start",
      behavior: "smooth",
    });
  });

  it("computes a precise DOM correction when a rendered row is clipped below the viewport", () => {
    const scrollContainer = createScrollContainer({
      scrollTop: 0,
      clientHeight: 98,
      scrollHeight: 400,
    });
    const rowElement = createRowElement({
      top: 49,
      height: 74,
    });

    expect(
      resolveElementSelectionScrollTop({
        rowElement,
        scrollContainer,
      })
    ).toBe(25);
  });

  it("keeps oversized rendered rows stable when their start edge is already visible", () => {
    const scrollContainer = createScrollContainer({
      scrollTop: 20,
      clientHeight: 98,
      scrollHeight: 400,
    });
    const rowElement = createRowElement({
      top: 10,
      height: 140,
    });

    expect(
      resolveElementSelectionScrollTop({
        rowElement,
        scrollContainer,
      })
    ).toBeNull();
  });

  it("clamps the precise correction to the list tail for the final row", () => {
    const scrollContainer = createScrollContainer({
      scrollTop: 14600,
      clientHeight: 98,
      scrollHeight: 14700,
    });
    const rowElement = createRowElement({
      top: 49,
      height: 77,
    });

    expect(
      resolveElementSelectionScrollTop({
        rowElement,
        scrollContainer,
      })
    ).toBe(14602);
  });
});
