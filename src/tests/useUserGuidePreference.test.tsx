import { act, renderHook, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useModalStore } from "../store/useModalStore";
import { useUserGuidePreference } from "../hooks/useUserGuidePreference";

const HIDE_KEY = "press-insert-user-guide-hide-on-startup";
const LEGACY_KEY = "press-insert-welcome-seen";

describe("useUserGuidePreference", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useModalStore.setState({ openModals: new Map() });
  });

  it("auto-opens user guide when no preference is saved", async () => {
    renderHook(() => useUserGuidePreference());

    await waitFor(() => {
      expect(useModalStore.getState().isModalOpen("userGuide")).toBe(true);
    });
  });

  it("does not auto-open user guide when hide preference is true", async () => {
    localStorage.setItem(HIDE_KEY, "true");

    renderHook(() => useUserGuidePreference());

    await new Promise((r) => setTimeout(r, 100));
    expect(useModalStore.getState().isModalOpen("userGuide")).toBe(false);
  });

  it("auto-opens user guide when hide preference is false", async () => {
    localStorage.setItem(HIDE_KEY, "false");

    renderHook(() => useUserGuidePreference());

    await waitFor(() => {
      expect(useModalStore.getState().isModalOpen("userGuide")).toBe(true);
    });
  });

  it("respects legacy 'welcome seen' key for backward compatibility", async () => {
    localStorage.setItem(LEGACY_KEY, "true");

    renderHook(() => useUserGuidePreference());

    await new Promise((r) => setTimeout(r, 100));
    expect(useModalStore.getState().isModalOpen("userGuide")).toBe(false);
  });

  it("prefers new key over legacy key when both exist", async () => {
    localStorage.setItem(HIDE_KEY, "false");
    localStorage.setItem(LEGACY_KEY, "true");

    renderHook(() => useUserGuidePreference());

    await waitFor(() => {
      expect(useModalStore.getState().isModalOpen("userGuide")).toBe(true);
    });
  });

  it("persists hide preference and clears legacy key on modal close", async () => {
    localStorage.setItem(LEGACY_KEY, "true");

    const { result } = renderHook(() => useUserGuidePreference());

    act(() => {
      result.current.handleUserGuideModalClose(true);
    });

    expect(localStorage.getItem(HIDE_KEY)).toBe("true");
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    expect(result.current.hideUserGuideOnStartup).toBe(true);
  });

  it("persists show preference on modal close", async () => {
    const { result } = renderHook(() => useUserGuidePreference());

    act(() => {
      result.current.handleUserGuideModalClose(false);
    });

    expect(localStorage.getItem(HIDE_KEY)).toBe("false");
    expect(result.current.hideUserGuideOnStartup).toBe(false);
  });

  it("closes the modal via handleUserGuideModalClose", async () => {
    useModalStore.getState().openModal("userGuide");

    const { result } = renderHook(() => useUserGuidePreference());

    act(() => {
      result.current.handleUserGuideModalClose(false);
    });

    expect(useModalStore.getState().isModalOpen("userGuide")).toBe(false);
  });

  it("opens the modal via handleOpenUserGuide", async () => {
    localStorage.setItem(HIDE_KEY, "true");

    const { result } = renderHook(() => useUserGuidePreference());

    act(() => {
      result.current.handleOpenUserGuide();
    });

    expect(useModalStore.getState().isModalOpen("userGuide")).toBe(true);
  });

  it("reflects modal open state in isUserGuideModalOpen", async () => {
    localStorage.setItem(HIDE_KEY, "true");

    const { result } = renderHook(() => useUserGuidePreference());

    expect(result.current.isUserGuideModalOpen).toBe(false);

    act(() => {
      useModalStore.getState().openModal("userGuide");
    });

    expect(result.current.isUserGuideModalOpen).toBe(true);
  });
});
