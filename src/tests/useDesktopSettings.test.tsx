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
    useUiPreferencesStore.setState({
      autoAppendMultiTokenSpace: true,
      multiTokenSeparator: " ",
      multiTokenSentenceEnd: "",
    });
  });

  it("syncs effective multi-token separator to desktop settings on mount and on change", async () => {
    renderHook(() => useDesktopSettings());

    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_multi_token_separator", " ");
    });

    vi.mocked(setSetting).mockClear();

    // Toggle off → effective separator becomes ""
    act(() => {
      useUiPreferencesStore.getState().setAutoAppendMultiTokenSpace(false);
    });

    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_multi_token_separator", "");
    });

    vi.mocked(setSetting).mockClear();

    // Custom separator while enabled
    act(() => {
      useUiPreferencesStore.getState().setAutoAppendMultiTokenSpace(true);
      useUiPreferencesStore.getState().setMultiTokenSeparator(", ");
    });

    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_multi_token_separator", ", ");
    });
  });

  it("syncs effective multi-token sentence-end to desktop settings on mount and on change", async () => {
    renderHook(() => useDesktopSettings());

    // Default empty → synced as ""
    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_multi_token_sentence_end", "");
    });

    vi.mocked(setSetting).mockClear();

    // Set a custom sentence-end while enabled
    act(() => {
      useUiPreferencesStore.getState().setMultiTokenSentenceEnd("。");
    });

    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_multi_token_sentence_end", "。");
    });

    vi.mocked(setSetting).mockClear();

    // Toggle off → effective sentence-end becomes ""
    act(() => {
      useUiPreferencesStore.getState().setAutoAppendMultiTokenSpace(false);
    });

    await waitFor(() => {
      expect(setSetting).toHaveBeenCalledWith("pi_multi_token_sentence_end", "");
    });
  });
});
