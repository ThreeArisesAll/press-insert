import { mockSettings } from "../api/_mocks";
import { act, renderHook } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQuickInsertWindow } from "../hooks/useQuickInsertWindow";

const mockListen = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

describe("useQuickInsertWindow behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    mockListen.mockResolvedValue(() => {});
    mockInvoke.mockImplementation((command) => {
      if (command === "show_insert_window") {
        return Promise.resolve({
          window_title: "Editor",
          process_name: "editor.exe",
          window_handle: "0x001",
          focus_handle: "0x002",
        });
      }
      return Promise.resolve(true);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("showWindow sets isVisible to true", async () => {
    const { result } = renderHook(() => useQuickInsertWindow());

    await act(async () => {
      await result.current.showWindow();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.isVisible).toBe(true);
  });

  it("hideWindow sets isVisible to false", async () => {
    const { result } = renderHook(() => useQuickInsertWindow());

    await act(async () => {
      await result.current.showWindow();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.isVisible).toBe(true);

    await act(async () => {
      await result.current.hideWindow();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.isVisible).toBe(false);
  });

  it("keeps the input flow visible when the native window stays open", async () => {
    mockInvoke.mockImplementation((command) => Promise.resolve(command !== "hide_insert_window"));
    const { result } = renderHook(() => useQuickInsertWindow());

    await act(async () => {
      await result.current.showWindow();
      await result.current.hideWindow();
    });

    expect(result.current.isVisible).toBe(true);
  });

  it("keeps the input flow visible when native hide fails", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockInvoke.mockImplementation((command) =>
      command === "hide_insert_window" ? Promise.reject(new Error("hide failed")) : Promise.resolve(),
    );
    const { result } = renderHook(() => useQuickInsertWindow());

    await act(async () => {
      await result.current.showWindow();
      await result.current.hideWindow();
    });

    expect(result.current.isVisible).toBe(true);
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("insert-key listener shows window", async () => {
    let insertHandler: (() => Promise<void>) | null = null;

    mockListen.mockImplementation(async (_eventName, cb) => {
      insertHandler = cb;
      return () => {};
    });

    const { result } = renderHook(() => useQuickInsertWindow());

    await act(async () => {
      await Promise.resolve();
    });

    expect(insertHandler).not.toBeNull();

    await act(async () => {
      await insertHandler?.();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith("show_insert_window");
    expect(result.current.isVisible).toBe(true);
  });

  it("retries insert-key listener registration after transient failure", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let insertHandler: (() => Promise<void>) | null = null;

    mockListen.mockRejectedValueOnce(new Error("bridge not ready")).mockImplementationOnce(async (_eventName, cb) => {
      insertHandler = cb;
      return () => {};
    });

    const { result } = renderHook(() => useQuickInsertWindow());

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockListen).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });

    expect(mockListen).toHaveBeenCalledTimes(2);
    expect(insertHandler).not.toBeNull();

    await act(async () => {
      await insertHandler?.();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith("show_insert_window");
    expect(result.current.isVisible).toBe(true);
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});

vi.mock("../state/HotkeySettingsContext", () => ({ useHotkeySettings: () => ({ acceptedPrefs: mockSettings }) }));
