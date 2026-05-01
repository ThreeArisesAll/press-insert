import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useResolvedElement } from "../hooks/useResolvedElement";

describe("useResolvedElement", () => {
  let animationFrameCallbacks: FrameRequestCallback[];

  beforeEach(() => {
    animationFrameCallbacks = [];

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
      animationFrameCallbacks.push(callback);
      return animationFrameCallbacks.length;
    });

    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function flushAnimationFrames(): void {
    const callbacks = [...animationFrameCallbacks];
    animationFrameCallbacks = [];
    callbacks.forEach((callback) => callback(performance.now()));
  }

  it("resolves the latest element on the next animation frame", () => {
    let currentElement: HTMLDivElement | null = null;

    const { result } = renderHook(() =>
      useResolvedElement(
        () => currentElement,
        []
      )
    );

    expect(result.current).toBeNull();

    act(() => {
      currentElement = document.createElement("div");
      flushAnimationFrames();
    });

    expect(result.current).toBe(currentElement);
  });

  it("clears stale state before resolving a replacement element when the reset key changes", () => {
    const firstElement = document.createElement("div");
    const secondElement = document.createElement("div");
    let currentElement: HTMLDivElement | null = firstElement;

    const { result, rerender } = renderHook(
      ({ resetKey }) =>
        useResolvedElement(
          () => currentElement,
          [resetKey],
          { clearOnChange: resetKey }
        ),
      { initialProps: { resetKey: 1 } }
    );

    act(() => {
      flushAnimationFrames();
    });

    expect(result.current).toBe(firstElement);

    act(() => {
      currentElement = secondElement;
      rerender({ resetKey: 2 });
    });

    expect(result.current).toBeNull();

    act(() => {
      flushAnimationFrames();
    });

    expect(result.current).toBe(secondElement);
  });
});
