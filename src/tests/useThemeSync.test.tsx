import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act } from "./testUtils";
import { useThemeSync, useUiPreferencesStore } from "../store/useUiPreferencesStore";

const UI_STORAGE_KEY = "press-insert-ui-storage";

describe("useThemeSync", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.documentElement.classList.remove("light", "dark");
    useUiPreferencesStore.setState({
      theme: "system",
      windowBehavior: "normal",
      autoAppendMultiTokenSpace: true,
      multiTokenSeparator: " ",
      contentItemTooltipEnabled: false,
      soundEnabled: true,
      quickSettingsBarVisible: true,
      contentSortMode: "manual",
      contentSortDirection: "asc",
    });
  });

  it("applies the current theme class to the document on mount", () => {
    useUiPreferencesStore.setState({ theme: "dark" });

    renderHook(() => useThemeSync());

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
  });

  it("updates the document class when the store theme changes", () => {
    const { rerender } = renderHook(() => useThemeSync());

    expect(document.documentElement.classList.contains("light")).toBe(true);

    act(() => {
      useUiPreferencesStore.getState().setTheme("dark");
    });
    rerender();

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
  });

  it("reacts to system theme changes when the theme is system", () => {
    let isDark = false;
    const mediaQuery = {
      get matches() {
        return isDark;
      },
      addEventListener: vi.fn<(type: string, listener: EventListener) => void>(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
    vi.spyOn(window, "matchMedia").mockReturnValue(mediaQuery as unknown as MediaQueryList);

    renderHook(() => useThemeSync());

    // Default system theme is light
    expect(document.documentElement.classList.contains("light")).toBe(true);

    isDark = true;
    const changeHandler = mediaQuery.addEventListener.mock.calls.find(
      (call) => call[0] === "change",
    )?.[1] as EventListener;
    changeHandler(new Event("change"));

    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("syncs theme from storage events emitted by other windows", () => {
    renderHook(() => useThemeSync());

    expect(useUiPreferencesStore.getState().theme).toBe("system");
    expect(document.documentElement.classList.contains("light")).toBe(true);

    localStorage.setItem(UI_STORAGE_KEY, JSON.stringify({ state: { theme: "dark" } }));

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: UI_STORAGE_KEY, newValue: localStorage.getItem(UI_STORAGE_KEY) }),
      );
    });

    expect(useUiPreferencesStore.getState().theme).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("ignores storage events for other keys", () => {
    useUiPreferencesStore.setState({ theme: "light" });

    renderHook(() => useThemeSync());

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: "some-other-key", newValue: JSON.stringify({ state: { theme: "dark" } }) }),
      );
    });

    expect(useUiPreferencesStore.getState().theme).toBe("light");
  });

  it("ignores malformed storage values", () => {
    renderHook(() => useThemeSync());

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: UI_STORAGE_KEY, newValue: "not-json" }));
    });

    expect(useUiPreferencesStore.getState().theme).toBe("system");
  });
});
