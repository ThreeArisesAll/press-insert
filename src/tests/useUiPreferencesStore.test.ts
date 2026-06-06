import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useUiPreferencesStore,
  resolveEffectiveTheme,
  applyThemeToDocument,
  getPersistedTheme,
} from "../store/useUiPreferencesStore";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useUiPreferencesStore.setState({
    theme: "system",
    windowBehavior: "normal",
    autoAppendComboSpace: true,
    contentItemTooltipEnabled: false,
    soundEnabled: true,
    contentSortMode: "manual",
    contentSortDirection: "asc",
  });
});

// ---------------------------------------------------------------------------
// Simple setters
// ---------------------------------------------------------------------------
describe("useUiPreferencesStore — simple setters", () => {
  it("sets theme", () => {
    useUiPreferencesStore.getState().setTheme("dark");
    expect(useUiPreferencesStore.getState().theme).toBe("dark");
  });

  it("sets autoAppendComboSpace", () => {
    useUiPreferencesStore.getState().setAutoAppendComboSpace(false);
    expect(useUiPreferencesStore.getState().autoAppendComboSpace).toBe(false);
  });

  it("sets contentItemTooltipEnabled", () => {
    useUiPreferencesStore.getState().setContentItemTooltipEnabled(true);
    expect(useUiPreferencesStore.getState().contentItemTooltipEnabled).toBe(true);
  });

  it("sets soundEnabled", () => {
    useUiPreferencesStore.getState().setSoundEnabled(false);
    expect(useUiPreferencesStore.getState().soundEnabled).toBe(false);
  });

  it("sets contentSortMode", () => {
    useUiPreferencesStore.getState().setContentSortMode("rapid-id");
    expect(useUiPreferencesStore.getState().contentSortMode).toBe("rapid-id");
  });

  it("sets contentSortDirection", () => {
    useUiPreferencesStore.getState().setContentSortDirection("desc");
    expect(useUiPreferencesStore.getState().contentSortDirection).toBe("desc");
  });
});

// ---------------------------------------------------------------------------
// setWindowBehavior — async with rollback and sequence guard
// ---------------------------------------------------------------------------
describe("useUiPreferencesStore — setWindowBehavior", () => {
  it("optimistically sets windowBehavior", async () => {
    mockInvoke.mockResolvedValue(undefined);

    const setPromise = useUiPreferencesStore.getState().setWindowBehavior("always-on-top");

    // Optimistic update applied immediately
    expect(useUiPreferencesStore.getState().windowBehavior).toBe("always-on-top");

    await setPromise;
  });

  it("keeps windowBehavior when invoke succeeds", async () => {
    mockInvoke.mockResolvedValue(undefined);

    await useUiPreferencesStore.getState().setWindowBehavior("minimize");

    expect(useUiPreferencesStore.getState().windowBehavior).toBe("minimize");
    expect(mockInvoke).toHaveBeenCalledWith("set_window_behavior", { input: { mode: "minimize" } });
  });

  it("rolls back windowBehavior on invoke failure", async () => {
    useUiPreferencesStore.getState().setWindowBehavior("normal");
    mockInvoke.mockRejectedValue(new Error("Tauri error"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await useUiPreferencesStore.getState().setWindowBehavior("always-on-top");

    expect(useUiPreferencesStore.getState().windowBehavior).toBe("normal");

    consoleSpy.mockRestore();
  });

  it("does not roll back when a newer request has been made", async () => {
    useUiPreferencesStore.getState().setWindowBehavior("normal");

    // First request: will fail after delay
    let rejectFirst: (reason: unknown) => void;
    mockInvoke.mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectFirst = reject;
      }),
    );

    // Second request: succeeds immediately
    mockInvoke.mockResolvedValueOnce(undefined);

    const firstPromise = useUiPreferencesStore.getState().setWindowBehavior("minimize");
    const secondPromise = useUiPreferencesStore.getState().setWindowBehavior("always-on-top");

    await secondPromise;
    expect(useUiPreferencesStore.getState().windowBehavior).toBe("always-on-top");

    // First request fails — should NOT roll back because seq is stale
    rejectFirst!(new Error("stale error"));
    await firstPromise;

    expect(useUiPreferencesStore.getState().windowBehavior).toBe("always-on-top");
  });
});

// ---------------------------------------------------------------------------
// resolveEffectiveTheme
// ---------------------------------------------------------------------------
describe("resolveEffectiveTheme", () => {
  it("returns 'light' for light theme", () => {
    expect(resolveEffectiveTheme("light")).toBe("light");
  });

  it("returns 'dark' for dark theme", () => {
    expect(resolveEffectiveTheme("dark")).toBe("dark");
  });

  it("resolves 'system' to matchMedia result", () => {
    // Default in happy-dom is light
    expect(resolveEffectiveTheme("system")).toBe("light");
  });
});

// ---------------------------------------------------------------------------
// applyThemeToDocument
// ---------------------------------------------------------------------------
describe("applyThemeToDocument", () => {
  it("adds dark class to document root for dark theme", () => {
    applyThemeToDocument("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
  });

  it("adds light class to document root for light theme", () => {
    applyThemeToDocument("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getPersistedTheme
// ---------------------------------------------------------------------------
describe("getPersistedTheme", () => {
  it("returns 'system' when no storage exists", () => {
    expect(getPersistedTheme()).toBe("system");
  });

  it("reads theme from per-slice storage key", () => {
    localStorage.setItem("press-insert-ui-storage", JSON.stringify({ state: { theme: "dark" } }));

    expect(getPersistedTheme()).toBe("dark");
  });

  it("falls back to legacy monolithic storage key", () => {
    // Remove per-slice key so function falls through to legacy key
    localStorage.removeItem("press-insert-ui-storage");
    localStorage.setItem("press-insert-storage", JSON.stringify({ state: { theme: "light" } }));

    expect(getPersistedTheme()).toBe("light");
  });

  it("falls back to legacy standalone theme key", () => {
    // Remove per-slice and monolithic keys so function falls through to standalone key
    localStorage.removeItem("press-insert-ui-storage");
    localStorage.removeItem("press-insert-storage");
    localStorage.setItem("press-insert-theme", "dark");

    expect(getPersistedTheme()).toBe("dark");
  });

  it("prioritizes per-slice key over legacy keys", () => {
    localStorage.setItem("press-insert-ui-storage", JSON.stringify({ state: { theme: "dark" } }));
    localStorage.setItem("press-insert-storage", JSON.stringify({ state: { theme: "light" } }));
    localStorage.setItem("press-insert-theme", "light");

    expect(getPersistedTheme()).toBe("dark");
  });

  it("returns 'system' for invalid theme values", () => {
    localStorage.setItem("press-insert-ui-storage", JSON.stringify({ state: { theme: "invalid" } }));

    expect(getPersistedTheme()).toBe("system");
  });

  it("returns 'system' when localStorage throws", () => {
    const getItemSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage error");
    });

    expect(getPersistedTheme()).toBe("system");

    getItemSpy.mockRestore();
  });
});
