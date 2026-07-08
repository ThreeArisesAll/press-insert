import { act, renderHook, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setSetting } from "../api";
import { useDesktopSettings } from "../hooks/useDesktopSettings";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

vi.mock("../api", () => ({ setSetting: vi.fn() }));

describe("useDesktopSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(setSetting).mockResolvedValue(undefined);
    useUiPreferencesStore.setState({ autoAppendComboSpace: true });
  });

  it("syncs autoAppendComboSpace to desktop settings on mount and on change", async () => {
    renderHook(() => useDesktopSettings());

    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_auto_append_combo_space", "true");
    });

    vi.mocked(setSetting).mockClear();

    act(() => {
      useUiPreferencesStore.getState().setAutoAppendComboSpace(false);
    });

    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_auto_append_combo_space", "false");
    });
  });
});
