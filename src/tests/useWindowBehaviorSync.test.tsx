import { act, renderHook } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockListen = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../utils/tauriEnvironment", () => ({ checkTauriInternals: () => true }));

describe("useWindowBehaviorSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
  });

  it("syncs the persisted window behavior from backend on mount", async () => {
    mockListen.mockResolvedValue(vi.fn());
    mockInvoke.mockResolvedValue("always-on-top");

    const { useWindowBehaviorSync } = await import("../hooks/useWindowBehaviorSync");
    const { useUiPreferencesStore } = await import("../store/useUiPreferencesStore");
    useUiPreferencesStore.setState({ windowBehavior: "minimize" });

    renderHook(() => useWindowBehaviorSync());

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith("get_window_behavior");
    expect(useUiPreferencesStore.getState().windowBehavior).toBe("always-on-top");
  });

  it("cleans up late listener registration after unmount", async () => {
    const lateUnlisten = vi.fn();
    let resolveListen: ((unlisten: () => void) => void) | null = null;

    mockListen.mockImplementation(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = resolve;
        }),
    );
    mockInvoke.mockResolvedValue("always-on-top");

    const { useWindowBehaviorSync } = await import("../hooks/useWindowBehaviorSync");
    const { unmount } = renderHook(() => useWindowBehaviorSync());

    unmount();

    await act(async () => {
      resolveListen?.(lateUnlisten);
      await Promise.resolve();
    });

    expect(lateUnlisten).toHaveBeenCalledTimes(1);
  });

  it("updates store when window-behavior-changed event fires", async () => {
    let listener: ((event: { payload: string }) => void) | null = null;
    mockListen.mockImplementation(async (_eventName: string, callback: (event: { payload: string }) => void) => {
      listener = callback;
      return vi.fn();
    });
    mockInvoke.mockResolvedValue("normal");

    const { useWindowBehaviorSync } = await import("../hooks/useWindowBehaviorSync");
    const { useUiPreferencesStore } = await import("../store/useUiPreferencesStore");

    renderHook(() => useWindowBehaviorSync());

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      listener?.({ payload: "always-on-top" });
    });

    expect(useUiPreferencesStore.getState().windowBehavior).toBe("always-on-top");
  });
});
