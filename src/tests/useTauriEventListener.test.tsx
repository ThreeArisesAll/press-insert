import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockListen = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

describe("useTauriEventListener", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("routes events to the latest handler without re-registering", async () => {
    let listener: ((event: { payload: string }) => void) | null = null;
    mockListen.mockImplementation(
      async (_eventName: string, callback: (event: { payload: string }) => void) => {
        listener = callback;
        return vi.fn();
      }
    );

    const { useTauriEventListener } = await import("../hooks/useTauriEventListener");
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();

    const { rerender } = renderHook(
      ({ handler }) => useTauriEventListener<string>("demo://event", handler),
      { initialProps: { handler: firstHandler } }
    );

    await act(async () => {
      await Promise.resolve();
    });

    rerender({ handler: secondHandler });

    act(() => {
      listener?.({ payload: "updated" });
    });

    expect(mockListen).toHaveBeenCalledTimes(1);
    expect(firstHandler).not.toHaveBeenCalled();
    expect(secondHandler).toHaveBeenCalledWith({ payload: "updated" });
  });

  it("cleans up listeners that resolve after unmount", async () => {
    const lateUnlisten = vi.fn();
    let resolveListen: ((unlisten: () => void) => void) | null = null;

    mockListen.mockImplementation(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = resolve;
        })
    );

    const { useTauriEventListener } = await import("../hooks/useTauriEventListener");
    const { unmount } = renderHook(() =>
      useTauriEventListener<string>("demo://event", vi.fn())
    );

    unmount();

    await act(async () => {
      resolveListen?.(lateUnlisten);
      await Promise.resolve();
    });

    expect(lateUnlisten).toHaveBeenCalledTimes(1);
  });
});
