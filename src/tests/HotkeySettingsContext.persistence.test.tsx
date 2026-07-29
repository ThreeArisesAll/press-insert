import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockSettings } from "../api/_mocks";
import { HotkeySettingsProvider, useHotkeySettings } from "../state/HotkeySettingsContext";

const getSettings = vi.fn();
const setSettings = vi.fn();
let prefsChanged: ((event: { payload: typeof mockSettings }) => void) | undefined;

vi.mock("../api", () => ({
  getSettings: () => getSettings(),
  setSettings: (prefs: typeof mockSettings) => setSettings(prefs),
  getHotkeyCapability: vi.fn(async () => ({})),
  isTauri: true,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_event: string, handler: (event: { payload: typeof mockSettings }) => void) => {
    prefsChanged = handler;
    return () => undefined;
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  return <HotkeySettingsProvider>{children}</HotkeySettingsProvider>;
}

describe("HotkeySettingsContext persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prefsChanged = undefined;
    getSettings.mockResolvedValue({ ...mockSettings });
    setSettings.mockResolvedValue(undefined);
  });

  it("ignores an older preferences event while a newer save is pending", async () => {
    const { result } = renderHook(() => useHotkeySettings(), { wrapper });
    await waitFor(() => expect(result.current.prefs).not.toBeNull());
    await waitFor(() => expect(prefsChanged).toBeDefined());

    await act(async () => {
      await result.current.updatePrefs((current) => ({ ...current, activeLlmProvider: "deepseek" }));
    });

    let finishNewestSave!: () => void;
    setSettings.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishNewestSave = resolve;
        }),
    );
    let newestSave!: Promise<boolean>;
    act(() => {
      newestSave = result.current.updatePrefs((current) => ({ ...current, activeLlmProvider: "codex_oauth" }));
    });
    await waitFor(() => expect(setSettings).toHaveBeenCalledTimes(2));

    act(() => {
      prefsChanged?.({ payload: { ...mockSettings, activeLlmProvider: "deepseek" } });
    });
    expect(result.current.prefs?.activeLlmProvider).toBe("codex_oauth");

    finishNewestSave();
    await act(async () => {
      await newestSave;
    });
    expect(setSettings.mock.calls.at(-1)?.[0].activeLlmProvider).toBe("codex_oauth");
  });

  it("reports a failed save and restores the persisted preferences", async () => {
    const { result } = renderHook(() => useHotkeySettings(), { wrapper });
    await waitFor(() => expect(result.current.prefs).not.toBeNull());
    setSettings.mockRejectedValueOnce(new Error("save failed"));

    let saved = true;
    await act(async () => {
      saved = await result.current.updatePrefs((current) => ({ ...current, activeLlmProvider: "codex_oauth" }));
    });

    expect(saved).toBe(false);
    expect(result.current.prefs?.activeLlmProvider).toBe(mockSettings.activeLlmProvider);
  });

  it("serializes rapid provider switches and persists the newest selection", async () => {
    let finishFirstSave!: () => void;
    setSettings.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirstSave = resolve;
        }),
    );
    const { result } = renderHook(() => useHotkeySettings(), { wrapper });
    await waitFor(() => expect(result.current.prefs).not.toBeNull());

    let firstSave!: Promise<boolean>;
    let newestSave!: Promise<boolean>;
    act(() => {
      firstSave = result.current.updatePrefs((current) => ({ ...current, activeLlmProvider: "deepseek" }));
      newestSave = result.current.updatePrefs((current) => ({ ...current, activeLlmProvider: "openai" }));
    });

    await waitFor(() => expect(setSettings).toHaveBeenCalledTimes(1));
    expect(result.current.prefs?.activeLlmProvider).toBe("openai");
    finishFirstSave();
    await act(async () => {
      await Promise.all([firstSave, newestSave]);
    });

    expect(setSettings).toHaveBeenCalledTimes(2);
    expect(setSettings.mock.calls[0][0].activeLlmProvider).toBe("deepseek");
    expect(setSettings.mock.calls[1][0].activeLlmProvider).toBe("openai");
    expect(result.current.prefs?.activeLlmProvider).toBe("openai");
  });
});
