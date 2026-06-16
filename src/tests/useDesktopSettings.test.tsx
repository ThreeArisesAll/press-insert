import { act, renderHook, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSetting, setSetting } from "../api";
import { SETTINGS_SYNC_EVENT } from "../constants/settingsEvents";
import { useDesktopSettings } from "../hooks/useDesktopSettings";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

vi.mock("../api", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

const CONTENT_ITEM_TOOLTIP_SETTING_KEY = "pi_content_item_tooltip_enabled";

describe("useDesktopSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useUiPreferencesStore.setState({ autoAppendComboSpace: true, contentItemTooltipEnabled: false, theme: "system" });

    vi.mocked(setSetting).mockResolvedValue(undefined);
    vi.mocked(getSetting).mockImplementation(async (_key: string) => {
      return null;
    });
  });

  it("loads persisted Content Tooltip state from desktop settings", async () => {
    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === CONTENT_ITEM_TOOLTIP_SETTING_KEY) {
        return "true";
      }

      return null;
    });

    renderHook(() => useDesktopSettings());

    await waitFor(() => {
      expect(useUiPreferencesStore.getState().contentItemTooltipEnabled).toBe(true);
    });
  });

  it("seeds desktop settings from the current store when Content Tooltip has no backend value", async () => {
    useUiPreferencesStore.setState({ contentItemTooltipEnabled: true });

    renderHook(() => useDesktopSettings());

    await waitFor(() => {
      expect(vi.mocked(setSetting)).toHaveBeenCalledWith(CONTENT_ITEM_TOOLTIP_SETTING_KEY, "true");
    });
    expect(useUiPreferencesStore.getState().contentItemTooltipEnabled).toBe(true);
  });

  it("writes Content Tooltip changes back to desktop settings after initialization", async () => {
    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === CONTENT_ITEM_TOOLTIP_SETTING_KEY) {
        return "true";
      }

      return null;
    });

    renderHook(() => useDesktopSettings());

    await waitFor(() => {
      expect(useUiPreferencesStore.getState().contentItemTooltipEnabled).toBe(true);
    });

    vi.mocked(setSetting).mockClear();

    act(() => {
      useUiPreferencesStore.getState().setContentItemTooltipEnabled(false);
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

      return null;
    });

    renderHook(() => useDesktopSettings());

    await waitFor(() => {
      expect(useUiPreferencesStore.getState().contentItemTooltipEnabled).toBe(false);
    });

    vi.mocked(getSetting).mockImplementation(async (key: string) => {
      if (key === CONTENT_ITEM_TOOLTIP_SETTING_KEY) {
        return "true";
      }

      return null;
    });

    act(() => {
      window.dispatchEvent(new Event(SETTINGS_SYNC_EVENT));
    });

    await waitFor(() => {
      expect(useUiPreferencesStore.getState().contentItemTooltipEnabled).toBe(true);
    });
  });
});
