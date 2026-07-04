import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInputModeStore } from "../store/useInputModeStore";
import { useQuickInsertWindow } from "../hooks/useQuickInsertWindow";

const mockListen = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

describe("useQuickInsertWindow Escape handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockListen.mockResolvedValue(() => {});
    mockInvoke.mockImplementation((command) => {
      if (command === "show_insert_window") {
        return Promise.resolve({ window_title: "prev", process_name: "app", window_handle: "handle" });
      }
      return Promise.resolve(undefined);
    });
    act(() => {
      useInputModeStore.getState().setInputMode("normal");
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  type QuickInsertHookResult = ReturnType<typeof useQuickInsertWindow>;

  const enterVisibleState = async (hookResult: { current: QuickInsertHookResult }) => {
    await act(async () => {
      await hookResult.current.showWindow();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(hookResult.current.isVisible).toBe(true);
  };

  const dispatchEscape = () => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
  };

  const getInvokedCommands = () => {
    return mockInvoke.mock.calls.map((call) => call[0]);
  };

  it("keeps quick insert visible when inputMode is locate", async () => {
    const { result, unmount } = renderHook(() => useQuickInsertWindow());

    await enterVisibleState(result);

    act(() => {
      useInputModeStore.getState().setInputMode("locate");
    });
    dispatchEscape();

    expect(getInvokedCommands()).toEqual(["show_insert_window"]);
    unmount();
  });

  it("keeps quick insert visible when inputMode is combo", async () => {
    const { result, unmount } = renderHook(() => useQuickInsertWindow());

    await enterVisibleState(result);

    act(() => {
      useInputModeStore.getState().setInputMode("combo");
    });
    dispatchEscape();

    expect(getInvokedCommands()).toEqual(["show_insert_window"]);
    unmount();
  });

  it("still hides quick insert on Escape when inputMode is normal", async () => {
    const { result, unmount } = renderHook(() => useQuickInsertWindow());

    await enterVisibleState(result);

    act(() => {
      useInputModeStore.getState().setInputMode("normal");
    });
    dispatchEscape();

    await act(async () => {
      await Promise.resolve();
    });

    expect(getInvokedCommands()).toEqual(["show_insert_window", "hide_insert_window"]);
    unmount();
  });
});
