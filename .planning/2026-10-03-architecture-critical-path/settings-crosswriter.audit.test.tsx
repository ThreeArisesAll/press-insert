import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { UserPreferences } from "../../src/lib/types";
import { mockSettings } from "../../src/api/_mocks";
import { HotkeySettingsProvider, useHotkeySettings } from "../../src/state/HotkeySettingsContext";

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  setSettings: vi.fn(),
  prefsChanged: null as ((event: { payload: UserPreferences }) => void) | null,
}));

vi.mock("../../src/api", () => ({
  getSettings: () => mocks.getSettings(),
  setSettings: (prefs: UserPreferences) => mocks.setSettings(prefs),
  getHotkeyCapability: vi.fn(async () => ({})),
  isTauri: true,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_event: string, handler: (event: { payload: UserPreferences }) => void) => {
    mocks.prefsChanged = handler;
    return () => undefined;
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  return <HotkeySettingsProvider>{children}</HotkeySettingsProvider>;
}

describe("temporary architecture diagnostic using the production settings hook", () => {
  it("reproduces a tray microphone update being lost between queued full settings saves", async () => {
    const initial = { ...mockSettings, microphoneDeviceName: "initial-microphone" };
    let persisted = structuredClone(initial);
    let releaseFirst!: () => void;
    mocks.getSettings.mockImplementation(async () => structuredClone(persisted));
    mocks.setSettings.mockImplementation(async (prefs: UserPreferences) => {
      persisted = structuredClone(prefs);
    });
    mocks.setSettings.mockImplementationOnce(async (prefs: UserPreferences) => {
      // Match PreferencesStore::set: accept the complete supplied snapshot.
      persisted = structuredClone(prefs);
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
    });

    const { result } = renderHook(() => useHotkeySettings(), { wrapper });
    await waitFor(() => expect(result.current.prefs).not.toBeNull());
    await waitFor(() => expect(mocks.prefsChanged).not.toBeNull());

    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current.updatePrefs((current) => ({ ...current, activeLlmProvider: "deepseek" }));
      second = result.current.updatePrefs((current) => ({ ...current, activeLlmProvider: "openai" }));
    });
    await waitFor(() => expect(mocks.setSettings).toHaveBeenCalledTimes(1));

    // An independent native writer changes an unrelated field and publishes it.
    const traySnapshot = { ...persisted, microphoneDeviceName: "tray-selected-microphone" };
    persisted = structuredClone(traySnapshot);
    act(() => mocks.prefsChanged?.({ payload: traySnapshot }));
    expect(persisted.microphoneDeviceName).toBe("tray-selected-microphone");

    releaseFirst();
    await act(async () => {
      expect(await Promise.all([first, second])).toEqual([true, true]);
    });

    // Both saves reported success, yet the unrelated accepted tray change was lost.
    expect(persisted.activeLlmProvider).toBe("openai");
    expect(persisted.microphoneDeviceName).toBe("initial-microphone");
    expect(persisted.microphoneDeviceName).not.toBe(traySnapshot.microphoneDeviceName);
    expect(result.current.prefs?.microphoneDeviceName).toBe("initial-microphone");
  });
});
