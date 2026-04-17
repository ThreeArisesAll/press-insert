import { renderHook, act } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useQuickInsert } from "../hooks/useQuickInsert";
import { useGlobalKeydown } from "../hooks/useGlobalKeydown";
import { useAppStore } from "../store/useAppStore";
import { useContentStore } from "../store/useContentStore";
import { useNotificationStore } from "../store/useNotificationStore";
import type { Content } from "../types";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("../utils/templateInsert", () => ({
  resolveTemplateValuesForContent: vi.fn(async () => ({})),
}));

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  display_id: overrides.display_id ?? overrides.id ?? 1,
  library_id: overrides.library_id ?? 1,
  content_type: overrides.content_type ?? "text",
  text_value: overrides.text_value ?? "Test content",
  image_path: overrides.image_path ?? null,
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? 1,
  updated_at: overrides.updated_at ?? 1,
});

describe("useQuickInsert debounce locate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockInvoke.mockImplementation((command) => {
      if (command === "copy_and_paste_content") {
        return Promise.resolve({
          success: true,
          message: "ok",
          needs_manual_paste: false,
        });
      }
      return Promise.resolve(undefined);
    });

    act(() => {
      const store = useAppStore.getState();
      store.setContents([createContent({ id: 1, display_id: 1, library_id: 1 })]);
      store.setSelectedLibraryId(1);
      store.setInputMode("normal");
      store.setInputBuffer("");
      useContentStore.getState().setSelectedContentId(null);
      useNotificationStore.getState().clear();
    });
  });

  afterEach(() => {
    act(() => {
      useNotificationStore.getState().clear();
    });
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("does not paste automatically when debounce timer fires", async () => {
    renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })
      );
    });

    expect(useAppStore.getState().inputBuffer).toBe("1");

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(useAppStore.getState().selectedContentId).toBe(1);
    expect(useAppStore.getState().inputBuffer).toBe("1");
    expect(useAppStore.getState().inputMode).toBe("locate");
  });

  it("pastes only after Enter is pressed in locate mode", async () => {
    renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })
      );
    });

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 1 });
    expect(useAppStore.getState().inputBuffer).toBe("");
    expect(useAppStore.getState().inputMode).toBe("normal");
  });

  it("enqueues a manual paste notice when Enter-confirmed locate falls back to clipboard only", async () => {
    mockInvoke.mockImplementation((command) => {
      if (command === "copy_and_paste_content") {
        return Promise.resolve({
          success: false,
          message: "Content copied to clipboard - please paste manually (Ctrl+V)",
          needs_manual_paste: true,
        });
      }
      return Promise.resolve(undefined);
    });

    renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })
      );
    });

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await Promise.resolve();

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });
    await act(async () => {
      for (let index = 0; index < 10; index += 1) {
        await Promise.resolve();
      }
    });

    expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 1 });
    expect(useNotificationStore.getState().notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "info",
          message: "Content copied to clipboard - please paste manually (Ctrl+V)",
        }),
      ])
    );
  });

  it("keeps locate mode open when debounce locate has no match", async () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true })
      );
    });

    expect(useAppStore.getState().inputBuffer).toBe("9");

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(useContentStore.getState().selectedContentId).toBeNull();
    expect(useAppStore.getState().inputBuffer).toBe("9");
    expect(useAppStore.getState().inputMode).toBe("locate");
    expect(result.current.state).toBe("not-found");
    expect(result.current.isInvalid).toBe(false);
  });

  it("restarts the display ID buffer after a not-found result", async () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true })
      );
    });

    await act(async () => {
      vi.advanceTimersByTime(1500);
      await Promise.resolve();
    });

    expect(result.current.state).toBe("not-found");
    expect(useAppStore.getState().inputBuffer).toBe("9");

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })
      );
    });

    expect(useAppStore.getState().inputBuffer).toBe("1");
    expect(result.current.state).toBe("inputting");

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true })
      );
    });

    expect(useAppStore.getState().inputBuffer).toBe("12");

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
      );
    });
  });

  it("matches global display ID even when content belongs to another library", async () => {
    act(() => {
      const store = useAppStore.getState();
      store.setContents([
        createContent({ id: 1, display_id: 1, library_id: 1 }),
        createContent({ id: 2, display_id: 9, library_id: 2 }),
      ]);
      store.setSelectedLibraryId(1);
      store.setInputMode("normal");
      store.setInputBuffer("");
      useContentStore.getState().setSelectedContentId(null);
    });

    renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true })
      );
    });

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await Promise.resolve();

    expect(useAppStore.getState().selectedContentId).toBe(2);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      );
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 2 });
  });

  it("cancels locate on left/right arrows and still lets downstream handlers run", () => {
    const downstreamKeys: string[] = [];

    renderHook(() => {
      useQuickInsert();
      useGlobalKeydown(
        (event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            downstreamKeys.push(event.key);
          }
        },
        { priority: 10 }
      );
    });

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })
      );
    });
    expect(useAppStore.getState().inputMode).toBe("locate");
    expect(useAppStore.getState().inputBuffer).toBe("1");

    const leftEvent = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(leftEvent);
    });

    expect(leftEvent.defaultPrevented).toBe(true);
    expect(downstreamKeys).toEqual(["ArrowLeft"]);
    expect(useAppStore.getState().inputMode).toBe("normal");
    expect(useAppStore.getState().inputBuffer).toBe("");

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true })
      );
    });
    expect(useAppStore.getState().inputMode).toBe("locate");

    const rightEvent = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(rightEvent);
    });

    expect(rightEvent.defaultPrevented).toBe(true);
    expect(downstreamKeys).toEqual(["ArrowLeft", "ArrowRight"]);
    expect(useAppStore.getState().inputMode).toBe("normal");
    expect(useAppStore.getState().inputBuffer).toBe("");
  });
});
