import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockSettings } from "../api/_mocks";
import type { PreferencesPatch, PreferencesSnapshot, UserPreferences } from "../lib/types";
import { applyPreferencesPatch } from "../utils/preferencesPatch";
import { HotkeySettingsProvider, useHotkeySettings } from "../state/HotkeySettingsContext";

const getSettings = vi.fn();
const updateSettings = vi.fn();
let prefsChanged: ((event?: unknown) => void) | undefined;
let persisted: UserPreferences;
let revision: number;

function snapshot(): PreferencesSnapshot {
  return { prefs: structuredClone(persisted), revision };
}
function commit(changes: PreferencesPatch): PreferencesSnapshot {
  persisted = applyPreferencesPatch(persisted, changes);
  revision += 1;
  return snapshot();
}

vi.mock("../api", () => ({
  getSettings: () => getSettings(),
  updateSettings: (changes: PreferencesPatch) => updateSettings(changes),
  getHotkeyCapability: vi.fn(async () => ({})),
  isTauri: true,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_event: string, handler: (event?: unknown) => void) => {
    prefsChanged = handler;
    return () => undefined;
  }),
}));
function wrapper({ children }: { children: ReactNode }) {
  return <HotkeySettingsProvider>{children}</HotkeySettingsProvider>;
}
async function mountSettings() {
  const hook = renderHook(() => useHotkeySettings(), { wrapper });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await waitFor(() => expect(getSettings).toHaveBeenCalledTimes(2));
  return hook;
}
describe("HotkeySettingsContext persistence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prefsChanged = undefined;
    persisted = structuredClone(mockSettings);
    revision = 0;
    getSettings.mockImplementation(async () => snapshot());
    updateSettings.mockImplementation(async (changes: PreferencesPatch) => commit(changes));
  });

  it("commits Rapid rules together and retains the accepted snapshot on failure", async () => {
    const { result } = await mountSettings();
    const old = structuredClone(result.current.acceptedPrefs!.rapidRules);
    updateSettings.mockRejectedValueOnce(new Error("save failed"));
    await act(async () => {
      expect(
        await result.current.updatePrefs({ rapidRules: { enabled: true, separator: ", ", sentenceEnd: "。" } }),
      ).toBe(false);
    });
    expect(result.current.acceptedPrefs!.rapidRules).toEqual(old);
    expect(result.current.error).toContain("save failed");
    await act(async () => {
      expect(
        await result.current.updatePrefs({ rapidRules: { enabled: true, separator: ", ", sentenceEnd: "。" } }),
      ).toBe(true);
    });
    expect(result.current.acceptedPrefs!.rapidRules).toEqual({ enabled: true, separator: ", ", sentenceEnd: "。" });
    expect(updateSettings).toHaveBeenLastCalledWith({
      rapidRules: { enabled: true, separator: ", ", sentenceEnd: "。" },
    });
  });

  it("keeps newer confirmed Rapid rules when an old acknowledgement arrives and reloads them after restart", async () => {
    let acknowledge!: () => void;
    updateSettings.mockImplementationOnce(async (changes: PreferencesPatch) => {
      const old = commit(changes);
      await new Promise<void>((resolve) => {
        acknowledge = resolve;
      });
      return old;
    });
    const hook = await mountSettings();
    let saving!: Promise<boolean>;
    act(() => {
      saving = hook.result.current.updatePrefs({ rapidRules: { enabled: true, separator: ",", sentenceEnd: "." } });
    });
    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1));
    const newer = { enabled: true, separator: " / ", sentenceEnd: "。" };
    commit({ rapidRules: newer });
    act(() => prefsChanged?.());
    await waitFor(() => expect(hook.result.current.acceptedPrefs?.rapidRules).toEqual(newer));
    getSettings.mockRejectedValueOnce(new Error("confirmation read failed"));
    await act(async () => {
      acknowledge();
      expect(await saving).toBe(true);
    });
    expect(hook.result.current.acceptedPrefs?.rapidRules).toEqual(newer);
    hook.unmount();
    const restarted = renderHook(() => useHotkeySettings(), { wrapper });
    await waitFor(() => expect(restarted.result.current.loading).toBe(false));
    expect(restarted.result.current.acceptedPrefs?.rapidRules).toEqual(newer);
  });

  it("preserves a tray microphone edit between two queued provider edits", async () => {
    let finishFirst!: () => void;
    updateSettings.mockImplementationOnce(async (changes: PreferencesPatch) => {
      const oldAcknowledgement = commit(changes);
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      return oldAcknowledgement;
    });
    const { result } = await mountSettings();
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current.updatePrefs({ activeLlmProvider: "deepseek" });
      second = result.current.updatePrefs({ activeLlmProvider: "openai" });
    });
    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1));
    expect(result.current.prefs?.activeLlmProvider).toBe("openai");
    expect(result.current.acceptedPrefs?.activeLlmProvider).toBe(mockSettings.activeLlmProvider);
    commit({ microphoneDeviceName: "tray-selected-microphone" });
    act(() => prefsChanged?.());
    await waitFor(() => expect(result.current.prefs?.microphoneDeviceName).toBe("tray-selected-microphone"));
    expect(result.current.prefs?.activeLlmProvider).toBe("openai");
    expect(result.current.acceptedPrefs?.activeLlmProvider).toBe("deepseek");
    finishFirst();
    await act(async () => {
      expect(await Promise.all([first, second])).toEqual([true, true]);
    });
    expect(updateSettings.mock.calls.map(([patch]) => patch)).toEqual([
      { activeLlmProvider: "deepseek" },
      { activeLlmProvider: "openai" },
    ]);
    expect(persisted.microphoneDeviceName).toBe("tray-selected-microphone");
    expect(persisted.activeLlmProvider).toBe("openai");
    expect(result.current.prefs).toEqual(persisted);
    expect(result.current.acceptedPrefs).toEqual(persisted);
  });

  it("treats an old event payload as invalidation and keeps newer accepted state", async () => {
    const { result } = await mountSettings();
    await act(async () => {
      await result.current.updatePrefs({ activeLlmProvider: "openai" });
    });
    commit({ microphoneDeviceName: "external-microphone" });
    act(() => prefsChanged?.({ payload: { ...mockSettings, activeLlmProvider: "deepseek" } }));
    await waitFor(() => expect(result.current.prefs?.microphoneDeviceName).toBe("external-microphone"));
    expect(result.current.prefs?.activeLlmProvider).toBe("openai");
  });

  it("reports failure, restores authoritative state and does not poison queued edits", async () => {
    const { result } = await mountSettings();
    updateSettings.mockRejectedValueOnce(new Error("save failed"));
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current.updatePrefs({ activeLlmProvider: "codex_oauth" });
      second = result.current.updatePrefs({ qaSaveHistory: true });
    });
    await act(async () => {
      expect(await first).toBe(false);
    });
    await act(async () => {
      expect(await second).toBe(true);
    });
    expect(result.current.prefs?.activeLlmProvider).toBe(mockSettings.activeLlmProvider);
    expect(result.current.prefs?.qaSaveHistory).toBe(true);
    expect(persisted.qaSaveHistory).toBe(true);
  });

  it("keeps a successful commit when the following confirmation read fails", async () => {
    const { result } = await mountSettings();
    getSettings.mockRejectedValueOnce(new Error("read failed"));
    await act(async () => {
      expect(await result.current.updatePrefs({ activeLlmProvider: "openai" })).toBe(true);
    });
    expect(result.current.acceptedPrefs?.activeLlmProvider).toBe("openai");
    expect(result.current.prefs?.activeLlmProvider).toBe("openai");
    expect(result.current.error).toBe("read failed");
  });

  it("rejects an old acknowledgement after a newer read even if the next read fails", async () => {
    let acknowledge!: () => void;
    updateSettings.mockImplementationOnce(async (changes: PreferencesPatch) => {
      const accepted = commit(changes);
      await new Promise<void>((resolve) => {
        acknowledge = resolve;
      });
      return accepted;
    });
    const { result } = await mountSettings();
    let saving!: Promise<boolean>;
    act(() => {
      saving = result.current.updatePrefs({ activeLlmProvider: "openai" });
    });
    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1));
    commit({ microphoneDeviceName: "newer-tray-microphone" });
    act(() => prefsChanged?.());
    await waitFor(() => expect(result.current.acceptedPrefs?.microphoneDeviceName).toBe("newer-tray-microphone"));
    getSettings.mockRejectedValueOnce(new Error("read failed"));
    acknowledge();
    await act(async () => {
      expect(await saving).toBe(true);
    });
    expect(result.current.acceptedPrefs).toEqual(persisted);
    expect(result.current.prefs).toEqual(persisted);
  });

  it("exposes a hotkey rejection while retaining the actual binding", async () => {
    const { result } = await mountSettings();
    updateSettings.mockRejectedValueOnce(new Error("Translation hotkey collision"));
    await act(async () => {
      expect(await result.current.updatePrefs({ translationHotkey: { primary: "RightControl", modifiers: [] } })).toBe(
        false,
      );
    });
    expect(result.current.error).toBe("Translation hotkey collision");
    expect(result.current.prefs?.translationHotkey).toEqual(persisted.translationHotkey);
  });

  it("composes rapid functional edits against the pending draft", async () => {
    const { result } = await mountSettings();
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current.updatePrefs((current) => ({ qaSaveHistory: !current.qaSaveHistory }));
      second = result.current.updatePrefs((current) => ({ qaSaveHistory: !current.qaSaveHistory }));
    });
    await act(async () => {
      await Promise.all([first, second]);
    });
    expect(updateSettings.mock.calls.map(([patch]) => patch)).toEqual([
      { qaSaveHistory: true },
      { qaSaveHistory: false },
    ]);
    expect(result.current.prefs?.qaSaveHistory).toBe(false);
  });

  it("serializes invalidation reads and accepts a change during initial subscription", async () => {
    let finishInitial!: (prefs: PreferencesSnapshot) => void;
    getSettings.mockImplementationOnce(
      () =>
        new Promise<PreferencesSnapshot>((resolve) => {
          finishInitial = resolve;
        }),
    );
    const { result } = renderHook(() => useHotkeySettings(), { wrapper });
    await waitFor(() => expect(prefsChanged).toBeDefined());
    expect(getSettings).toHaveBeenCalledTimes(1);
    const initial = snapshot();
    commit({ microphoneDeviceName: "changed-during-subscription" });
    finishInitial(initial);
    await waitFor(() => expect(result.current.prefs?.microphoneDeviceName).toBe("changed-during-subscription"));
  });
});
