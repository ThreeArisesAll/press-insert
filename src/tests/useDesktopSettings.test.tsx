import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAutostartEnabled,
  getDirectInsertEnabled,
  getInsertCapabilityDiagnostics,
  getSetting,
  setAutostartEnabled,
  setDirectInsertEnabled,
  setSetting,
} from "../api/tauri";
import { SETTINGS_SYNC_EVENT } from "../constants/settingsEvents";
import { useDesktopSettings } from "../hooks/useDesktopSettings";
import { useAppStore } from "../store";

vi.mock("../api/tauri", () => ({
  getAutostartEnabled: vi.fn(),
  getDirectInsertEnabled: vi.fn(),
  getInsertCapabilityDiagnostics: vi.fn(),
  getSetting: vi.fn(),
  setAutostartEnabled: vi.fn(),
  setDirectInsertEnabled: vi.fn(),
  setSetting: vi.fn(),
}));

const CONTENT_ITEM_TOOLTIP_SETTING_KEY = "pi_content_item_tooltip_enabled";
const PASTE_HOTKEY_MODE_SETTING_KEY = "pi_paste_hotkey_mode";

describe("useDesktopSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.setState({
      autoAppendComboSpace: true,
      contentItemTooltipEnabled: false,
      directInsertEnabled: true,
      theme: "system",
    });

    vi.mocked(getDirectInsertEnabled).mockResolvedValue(true);
    vi.mocked(getAutostartEnabled).mockResolvedValue(false);
    vi.mocked(getInsertCapabilityDiagnostics).mockResolvedValue(null as never);
    vi.mocked(setAutostartEnabled).mockResolvedValue(false);
    vi.mocked(setDirectInsertEnabled).mockResolvedValue(undefined as never);
    vi.mocked(setSetting).mockResolvedValue(undefined);
    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === PASTE_HOTKEY_MODE_SETTING_KEY) {
        return "ctrl-v";
      }

      return null;
    });
  });

  it("loads persisted Content Tooltip state from desktop settings", async () => {
    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === CONTENT_ITEM_TOOLTIP_SETTING_KEY) {
        return "true";
      }

      if (key === PASTE_HOTKEY_MODE_SETTING_KEY) {
        return "ctrl-v";
      }

      return null;
    });

    renderHook(() =>
      useDesktopSettings({
        isSettingsCenterOpen: false,
        showAppNotice: vi.fn(),
      })
    );

    await waitFor(() => {
      expect(useAppStore.getState().contentItemTooltipEnabled).toBe(true);
    });
  });

  it("seeds desktop settings from the current store when Content Tooltip has no backend value", async () => {
    useAppStore.setState({ contentItemTooltipEnabled: true });

    renderHook(() =>
      useDesktopSettings({
        isSettingsCenterOpen: false,
        showAppNotice: vi.fn(),
      })
    );

    await waitFor(() => {
      expect(vi.mocked(setSetting)).toHaveBeenCalledWith(CONTENT_ITEM_TOOLTIP_SETTING_KEY, "true");
    });
    expect(useAppStore.getState().contentItemTooltipEnabled).toBe(true);
  });

  it("writes Content Tooltip changes back to desktop settings after initialization", async () => {
    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === CONTENT_ITEM_TOOLTIP_SETTING_KEY) {
        return "true";
      }

      if (key === PASTE_HOTKEY_MODE_SETTING_KEY) {
        return "ctrl-v";
      }

      return null;
    });

    renderHook(() =>
      useDesktopSettings({
        isSettingsCenterOpen: false,
        showAppNotice: vi.fn(),
      })
    );

    await waitFor(() => {
      expect(useAppStore.getState().contentItemTooltipEnabled).toBe(true);
    });

    vi.mocked(setSetting).mockClear();

    act(() => {
      useAppStore.getState().setContentItemTooltipEnabled(false);
    });

    await waitFor(() => {
      expect(vi.mocked(setSetting)).toHaveBeenCalledWith(CONTENT_ITEM_TOOLTIP_SETTING_KEY, "false");
    });
  });

  it("refreshes Content Tooltip state from desktop settings after a settings sync event", async () => {
    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === CONTENT_ITEM_TOOLTIP_SETTING_KEY) {
        return "false";
      }

      if (key === PASTE_HOTKEY_MODE_SETTING_KEY) {
        return "ctrl-v";
      }

      return null;
    });

    renderHook(() =>
      useDesktopSettings({
        isSettingsCenterOpen: false,
        showAppNotice: vi.fn(),
      })
    );

    await waitFor(() => {
      expect(useAppStore.getState().contentItemTooltipEnabled).toBe(false);
    });

    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === CONTENT_ITEM_TOOLTIP_SETTING_KEY) {
        return "true";
      }

      if (key === PASTE_HOTKEY_MODE_SETTING_KEY) {
        return "ctrl-v";
      }

      return null;
    });

    act(() => {
      window.dispatchEvent(new Event(SETTINGS_SYNC_EVENT));
    });

    await waitFor(() => {
      expect(useAppStore.getState().contentItemTooltipEnabled).toBe(true);
    });
  });
});
