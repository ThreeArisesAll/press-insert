import { mockSettings } from "../api/_mocks";
import { renderHook, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuickInsertWindow } from "../hooks/useQuickInsertWindow";

const mockListen = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

describe("useQuickInsertWindow listener cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("cleans up insert listener on unmount", async () => {
    const unlisten = vi.fn();

    mockListen.mockResolvedValueOnce(unlisten);

    const { unmount } = renderHook(() => useQuickInsertWindow());

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockListen).toHaveBeenCalledTimes(1);

    unmount();

    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});

vi.mock("../state/HotkeySettingsContext", () => ({ useHotkeySettings: () => ({ acceptedPrefs: mockSettings }) }));
