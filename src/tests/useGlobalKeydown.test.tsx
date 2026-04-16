import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../hooks/useGlobalKeydown";

const dispatchKeydown = (key = "Enter"): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event;
};

describe("useGlobalKeydown", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("dispatches handlers by priority desc, then subscription order", () => {
    const calls: string[] = [];

    renderHook(() => useGlobalKeydown(() => calls.push("low"), { priority: 10 }));
    renderHook(() => useGlobalKeydown(() => calls.push("high-first"), { priority: 30 }));
    renderHook(() => useGlobalKeydown(() => calls.push("high-second"), { priority: 30 }));

    act(() => {
      dispatchKeydown("a");
    });

    expect(calls).toEqual(["high-first", "high-second", "low"]);
  });

  it("stops downstream dispatch when stopGlobalKeydownDispatch is called", () => {
    const calls: string[] = [];

    renderHook(() =>
      useGlobalKeydown(
        (event) => {
          calls.push("first");
          stopGlobalKeydownDispatch(event);
        },
        { priority: 20 }
      )
    );
    renderHook(() => useGlobalKeydown(() => calls.push("second"), { priority: 10 }));

    act(() => {
      dispatchKeydown("b");
    });

    expect(calls).toEqual(["first"]);
  });

  it("stops downstream dispatch when stopPropagation is called", () => {
    const calls: string[] = [];

    renderHook(() =>
      useGlobalKeydown(
        (event) => {
          calls.push("first");
          event.stopPropagation();
        },
        { priority: 20 }
      )
    );
    renderHook(() => useGlobalKeydown(() => calls.push("second"), { priority: 10 }));

    act(() => {
      dispatchKeydown("c");
    });

    expect(calls).toEqual(["first"]);
  });

  it("respects enabled flag when toggled", () => {
    const handler = vi.fn();

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useGlobalKeydown(handler, {
          enabled,
          priority: 10,
        }),
      {
        initialProps: { enabled: false },
      }
    );

    act(() => {
      dispatchKeydown("d");
    });
    expect(handler).not.toHaveBeenCalled();

    rerender({ enabled: true });
    act(() => {
      dispatchKeydown("e");
    });
    expect(handler).toHaveBeenCalledTimes(1);

    rerender({ enabled: false });
    act(() => {
      dispatchKeydown("f");
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("uses the latest handler on rerender", () => {
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();

    const { rerender } = renderHook(
      ({ handler }: { handler: (event: KeyboardEvent) => void }) =>
        useGlobalKeydown(handler, { priority: 10 }),
      {
        initialProps: { handler: firstHandler },
      }
    );

    act(() => {
      dispatchKeydown("g");
    });
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).not.toHaveBeenCalled();

    rerender({ handler: secondHandler });
    act(() => {
      dispatchKeydown("h");
    });

    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(1);
  });

  it("unsubscribes on unmount", () => {
    const handler = vi.fn();
    const { unmount } = renderHook(() => useGlobalKeydown(handler, { priority: 10 }));

    unmount();

    act(() => {
      dispatchKeydown("i");
    });

    expect(handler).not.toHaveBeenCalled();
  });

  it("supports dynamic enabled toggling across multiple subscribers", () => {
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();

    const first = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useGlobalKeydown(
          () => {
            firstHandler();
          },
          { enabled, priority: 30 }
        ),
      {
        initialProps: { enabled: false },
      }
    );

    const second = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useGlobalKeydown(
          () => {
            secondHandler();
          },
          { enabled, priority: 10 }
        ),
      {
        initialProps: { enabled: true },
      }
    );

    act(() => {
      dispatchKeydown("j");
    });
    expect(firstHandler).not.toHaveBeenCalled();
    expect(secondHandler).toHaveBeenCalledTimes(1);

    first.rerender({ enabled: true });
    act(() => {
      dispatchKeydown("j");
    });
    expect(firstHandler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(2);

    second.rerender({ enabled: false });
    act(() => {
      dispatchKeydown("j");
    });
    expect(firstHandler).toHaveBeenCalledTimes(2);
    expect(secondHandler).toHaveBeenCalledTimes(2);

    first.rerender({ enabled: false });
    act(() => {
      dispatchKeydown("j");
    });
    expect(firstHandler).toHaveBeenCalledTimes(2);
    expect(secondHandler).toHaveBeenCalledTimes(2);
  });
});
