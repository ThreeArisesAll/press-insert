import { asContentId, asLibraryId } from "../types";
import { renderHook, act } from "./testUtils";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useQuickInsert } from "../hooks/useQuickInsert";
import { RAPID_ID_NOT_FOUND_DEBOUNCE_MS } from "../hooks/useRapidIdNotFoundDebounce";
import { useGlobalKeydown } from "../hooks/useGlobalKeydown";
import { useInputModeStore } from "../store/useInputModeStore";
import { useQuickInsertStore } from "../store/useQuickInsertStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { createContent } from "./helpers/contentFactory";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../utils/templateInsert", () => ({
  resolveTemplateValuesForContent: vi.fn(async () => ({})),
  resolveTemplateValuesForText: vi.fn(async () => ({})),
  EMPTY_TEMPLATE_VALUES: {},
}));

describe("useQuickInsert flow (no debounce)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockImplementation((command) => {
      if (command === "combo_perform_insert") {
        return Promise.resolve({ success: true, message: "ok", needs_manual_paste: false });
      }
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }
      return Promise.resolve(undefined);
    });

    act(() => {
      useContentDataStore
        .getState()
        .setContents([createContent({ id: asContentId(1), rapid_id: asContentId(1), library_id: asLibraryId(1) })]);
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useInputModeStore.getState().setIsLocateMode(false);
      useContentDataStore.getState().setSelectedContentId(null);
      useNotificationStore.getState().clear();
      useQuickInsertStore.getState().returnToNormal();
    });
  });

  afterEach(() => {
    act(() => {
      useNotificationStore.getState().clear();
      useQuickInsertStore.getState().returnToNormal();
      useInputModeStore.getState().setIsLocateMode(false);
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
    });
  });

  it("enters inputting state on digit key and shows live preview", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(result.current.quickInsertState).toBe("inputting");
    expect(result.current.currentIdBuffer).toBe("1");
    // Live preview should resolve the buffer to the matched content's text
    expect(result.current.previewText.length).toBeGreaterThan(0);
  });

  it("inserts content directly on Enter without debounce or intermediate state", async () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(result.current.quickInsertState).toBe("inputting");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith(
      "combo_perform_insert",
      expect.objectContaining({ parts: expect.arrayContaining([expect.objectContaining({ kind: "text" })]) }),
    );
    expect(result.current.quickInsertState).toBe("normal");
    expect(result.current.currentIdBuffer).toBe("");
  });

  it("does not set selectedContentId (no list highlight)", async () => {
    renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(useContentDataStore.getState().selectedContentId).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("shows not-found error when Enter pressed with no match", async () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("9");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(result.current.quickInsertState).toBe("inputting");
    expect(result.current.error).not.toBeNull();
    expect(result.current.error?.key).toBe("inputIndicator.notFound");
    expect(result.current.currentIdBuffer).toBe("9");
  });

  it("clears error and restarts buffer when typing after not-found", async () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(result.current.error).not.toBeNull();

    // Type a new digit — should replace buffer and clear error
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("1");
    expect(result.current.quickInsertState).toBe("inputting");
    expect(result.current.error).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
  });

  it("enqueues a manual paste notice when insert falls back to clipboard only", async () => {
    mockInvoke.mockImplementation((command) => {
      if (command === "combo_perform_insert") {
        return Promise.resolve({
          success: false,
          message: "Content copied to clipboard - please paste manually (Ctrl+V)",
          needs_manual_paste: true,
        });
      }
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }
      return Promise.resolve(undefined);
    });

    renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith(
      "combo_perform_insert",
      expect.objectContaining({ parts: expect.arrayContaining([expect.objectContaining({ kind: "text" })]) }),
    );
    expect(useNotificationStore.getState().notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "info",
          message: "Content copied to clipboard - please paste manually (Ctrl+V)",
        }),
      ]),
    );
  });

  it("matches global Rapid ID even when content belongs to another library", async () => {
    act(() => {
      useContentDataStore
        .getState()
        .setContents([
          createContent({ id: asContentId(1), rapid_id: asContentId(1), library_id: asLibraryId(1) }),
          createContent({ id: asContentId(2), rapid_id: asContentId(9), library_id: asLibraryId(2) }),
        ]);
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
    });

    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("9");
    expect(result.current.previewText).not.toBe("");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith(
      "combo_perform_insert",
      expect.objectContaining({ parts: expect.arrayContaining([expect.objectContaining({ kind: "text" })]) }),
    );
  });

  it("cancels on Escape and returns to normal state", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(result.current.quickInsertState).toBe("inputting");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });

    expect(result.current.quickInsertState).toBe("normal");
    expect(result.current.currentIdBuffer).toBe("");
    expect(useInputModeStore.getState().isLocateMode).toBe(false);
    expect(useInputModeStore.getState().inputMode).toBe("normal");
  });

  it("cancels on Backspace when buffer has single char", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("1");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });

    expect(result.current.quickInsertState).toBe("normal");
    expect(result.current.currentIdBuffer).toBe("");
  });

  it("deletes last char on Backspace when buffer has multiple chars", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("12");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("1");
    expect(result.current.quickInsertState).toBe("inputting");
  });

  it("intercepts arrow keys and prevents downstream handlers during inputting", () => {
    const downstreamKeys: string[] = [];

    renderHook(() => {
      useQuickInsert();
      useGlobalKeydown(
        (event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            downstreamKeys.push(event.key);
          }
        },
        { priority: 10 },
      );
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    const leftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(leftEvent);
    });

    expect(leftEvent.defaultPrevented).toBe(true);
    expect(downstreamKeys).toEqual([]);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
  });

  it("does not activate when inputMode is combo", () => {
    act(() => {
      useInputModeStore.getState().setInputMode("combo");
    });

    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(result.current.quickInsertState).toBe("normal");
    expect(result.current.currentIdBuffer).toBe("");

    act(() => {
      useInputModeStore.getState().setInputMode("normal");
    });
  });

  it("prevents double-insert when Enter pressed rapidly twice", async () => {
    let resolveInsert: (() => void) | null = null;
    mockInvoke.mockImplementation((command) => {
      if (command === "combo_perform_insert") {
        return new Promise((resolve) => {
          resolveInsert = () => resolve({ success: true, message: "ok", needs_manual_paste: false });
        });
      }
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }
      return Promise.resolve(undefined);
    });

    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    // First Enter — starts insert
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    // Flush microtasks so resolveTemplateValuesForContent completes and invoke is called
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(result.current.isInserting).toBe(true);
    expect(mockInvoke).toHaveBeenCalledTimes(1);

    // Second Enter while still inserting — should be ignored (isInserting guard)
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    // The second Enter must NOT have triggered another invoke call
    expect(mockInvoke).toHaveBeenCalledTimes(1);

    // Resolve to clean up
    resolveInsert!();
  });

  it("blocks all key events during insert state", async () => {
    let resolveInsert: (() => void) | null = null;
    mockInvoke.mockImplementation((command) => {
      if (command === "combo_perform_insert") {
        return new Promise((resolve) => {
          resolveInsert = () => resolve({ success: true, message: "ok", needs_manual_paste: false });
        });
      }
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }
      return Promise.resolve(undefined);
    });

    renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    // Flush microtasks so resolveTemplateValuesForContent completes and invoke is called
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    // Try pressing keys while inserting
    const digitEvent = new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(digitEvent);
    });
    expect(digitEvent.defaultPrevented).toBe(true);

    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(escEvent);
    });
    expect(escEvent.defaultPrevented).toBe(true);

    // Resolve to clean up
    resolveInsert!();
  });
});

describe("useQuickInsert debounced not-found detection (no Enter needed)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockInvoke.mockImplementation((command) => {
      if (command === "combo_perform_insert") {
        return Promise.resolve({ success: true, message: "ok", needs_manual_paste: false });
      }
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }
      return Promise.resolve(undefined);
    });

    act(() => {
      useContentDataStore
        .getState()
        .setContents([
          createContent({ id: asContentId(1), rapid_id: asContentId(1), library_id: asLibraryId(1) }),
          createContent({ id: asContentId(99), rapid_id: asContentId(99), library_id: asLibraryId(1) }),
        ]);
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useInputModeStore.getState().setIsLocateMode(false);
      useContentDataStore.getState().setSelectedContentId(null);
      useNotificationStore.getState().clear();
      useQuickInsertStore.getState().returnToNormal();
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not surface an error while the user is actively typing (debounce resets)", () => {
    const { result } = renderHook(() => useQuickInsert());

    // "9" is non-existent but a prefix of valid "99"
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });
    expect(result.current.error).toBeNull();

    // Most of the debounce window elapses — still no error
    act(() => {
      vi.advanceTimersByTime(RAPID_ID_NOT_FOUND_DEBOUNCE_MS - 50);
    });
    expect(result.current.error).toBeNull();

    // Complete to "99" (matched) — debounce resets, no error
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });
    expect(result.current.currentIdBuffer).toBe("99");
    expect(result.current.error).toBeNull();

    act(() => {
      vi.advanceTimersByTime(RAPID_ID_NOT_FOUND_DEBOUNCE_MS + 50);
    });
    expect(result.current.error).toBeNull();
  });

  it("surfaces an advisory not-found error after a typing pause, without Enter", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", bubbles: true, cancelable: true }));
    });
    expect(result.current.error).toBeNull();

    act(() => {
      vi.advanceTimersByTime(RAPID_ID_NOT_FOUND_DEBOUNCE_MS);
    });

    expect(result.current.error).not.toBeNull();
    expect(result.current.error?.key).toBe("inputIndicator.notFound");
    expect(result.current.error?.params).toEqual({ id: "5" });
    // No insert attempted — the error flow was entered without a commit
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("clears the advisory error when the buffer becomes matched (prefix completion)", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });
    act(() => {
      vi.advanceTimersByTime(RAPID_ID_NOT_FOUND_DEBOUNCE_MS);
    });
    expect(result.current.error).not.toBeNull();

    // Complete to "99" (matched) → advisory clears immediately
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });
    expect(result.current.currentIdBuffer).toBe("99");
    expect(result.current.error).toBeNull();
  });

  it("appends (does not replace) the buffer when typing after an advisory error", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", bubbles: true, cancelable: true }));
    });
    act(() => {
      vi.advanceTimersByTime(RAPID_ID_NOT_FOUND_DEBOUNCE_MS);
    });
    expect(result.current.error).not.toBeNull();

    // Advisory errors do not trigger replace-on-error; the next digit appends
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    expect(result.current.currentIdBuffer).toBe("51");
    expect(result.current.error).toBeNull();
  });

  it("Enter confirms the advisory error into a replace-on-error error", async () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", bubbles: true, cancelable: true }));
    });
    act(() => {
      vi.advanceTimersByTime(RAPID_ID_NOT_FOUND_DEBOUNCE_MS);
    });
    expect(result.current.error).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(result.current.error?.key).toBe("inputIndicator.notFound");
    expect(result.current.currentIdBuffer).toBe("5");

    // Confirmed error → next digit replaces (fresh start), not appends
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    expect(result.current.currentIdBuffer).toBe("1");
    expect(result.current.error).toBeNull();
  });

  it("clears the advisory error on Escape", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", bubbles: true, cancelable: true }));
    });
    act(() => {
      vi.advanceTimersByTime(RAPID_ID_NOT_FOUND_DEBOUNCE_MS);
    });
    expect(result.current.error).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(result.current.quickInsertState).toBe("normal");
    expect(result.current.error).toBeNull();
  });
});
