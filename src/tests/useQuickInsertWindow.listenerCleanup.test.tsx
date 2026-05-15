import { renderHook, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuickInsertWindow } from "../hooks/useQuickInsertWindow";

const mockListen = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(),
}));

describe("useQuickInsertWindow listener cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("cleans up previous insert listener when dependencies change", async () => {
    const firstUnlisten = vi.fn();
    const secondUnlisten = vi.fn();

    mockListen.mockResolvedValueOnce(firstUnlisten);
    mockListen.mockResolvedValueOnce(secondUnlisten);

    const onInsertPressedA = vi.fn();
    const onInsertPressedB = vi.fn();

    const { rerender, unmount } = renderHook(
      ({ onInsertPressed }: { onInsertPressed: () => void }) =>
        useQuickInsertWindow({
          enabled: true,
          onInsertPressed,
        }),
      {
        initialProps: {
          onInsertPressed: onInsertPressedA,
        },
      }
    );

    await act(async () => {
      await Promise.resolve();
    });

    rerender({ onInsertPressed: onInsertPressedB });

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockListen).toHaveBeenCalledTimes(2);
    expect(firstUnlisten).toHaveBeenCalledTimes(1);

    unmount();

    expect(secondUnlisten).toHaveBeenCalledTimes(1);
  });
});
