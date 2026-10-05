import { mockSettings } from "../api/_mocks";
import { asContentId, asLibraryId } from "../types";
import { renderHook, act } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuickInsert } from "../hooks/useQuickInsert";
import { useInputModeStore } from "../store/useInputModeStore";
import { useQuickInsertStore } from "../store/useQuickInsertStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { createContent } from "./helpers/contentFactory";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../utils/templateInsert", () => ({
  resolveTemplateValuesForTexts: vi.fn(async () => ({})),
  EMPTY_TEMPLATE_VALUES: {},
}));

describe("useQuickInsert multi token insert chaining", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockImplementation((command) => {
      if (command === "multi_token_perform_insert") {
        return Promise.resolve({ success: true, message: "ok" });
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
          createContent({
            id: asContentId(1),
            rapid_id: asContentId(1),
            library_id: asLibraryId(1),
            text_value: "Alpha",
          }),
          createContent({
            id: asContentId(2),
            rapid_id: asContentId(2),
            library_id: asLibraryId(1),
            text_value: "Beta",
          }),
          createContent({
            id: asContentId(3),
            rapid_id: asContentId(3),
            library_id: asLibraryId(1),
            text_value: "Gamma",
          }),
        ]);
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useInputModeStore.getState().setInputMode("normal");
      useContentDataStore.getState().setSelectedContentId(null);
      useNotificationStore.getState().clear();
      useQuickInsertStore.getState().returnToNormal();
    });
  });

  it("confirms an ID on + separator and allows typing the next ID", () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type "1"
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("1");

    // Press + to confirm
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual(["1"]);
    expect(result.current.currentIdBuffer).toBe("");

    // Type "2"
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });

    expect(result.current.currentIdBuffer).toBe("2");
    expect(result.current.confirmedTokens).toEqual(["1"]);
  });

  it("confirms an ID on , separator", () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual(["1"]);
    expect(result.current.currentIdBuffer).toBe("");
  });

  it("inserts multiple contents on Enter after chaining with +", async () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type 1 + 2
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual(["1"]);
    expect(result.current.currentIdBuffer).toBe("2");

    // Press Enter to insert all
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith("multi_token_perform_insert", {
      parts: [
        { kind: "text", text: "Alpha" },
        { kind: "text", text: "Beta" },
      ],
      separator: " ",
      sentenceEnd: "",
      templateValues: {},
    });
    expect(result.current.quickInsertState).toBe("normal");
  });

  it("Backspace on empty buffer removes last confirmed ID and restores it", () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type 1 + 2
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual(["1", "2"]);
    expect(result.current.currentIdBuffer).toBe("");

    // Backspace on empty buffer — should restore "2" to buffer
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual(["1"]);
    expect(result.current.currentIdBuffer).toBe("2");
  });

  it("Backspace on single-char buffer with confirmed IDs clears the char", () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type 1 + 2
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual(["1"]);
    expect(result.current.currentIdBuffer).toBe("2");

    // Backspace on single char "2" with confirmed IDs — clears buffer, keeps confirmed
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual(["1"]);
    expect(result.current.currentIdBuffer).toBe("");
  });

  it("shows not-found error when separator pressed with non-matching buffer", () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type 9 (non-existent) then +
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedTokens).toEqual([]);
    expect(result.current.error).not.toBeNull();
    expect(result.current.error?.key).toBe("inputIndicator.notFound");
  });

  it("shows not-found error when Enter pressed with non-matching ID in chain", async () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type 1 + 9 (non-existent)
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(result.current.error).not.toBeNull();
    expect(result.current.error?.key).toBe("inputIndicator.notFound");
  });

  it("provides previewItems for confirmed + current buffer", () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type 1 + 2
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });

    expect(result.current.previewItems).toHaveLength(2);
    expect(result.current.previewItems[0]).toEqual({ token: "1", previewText: "Alpha", isFile: false, filePath: null });
    expect(result.current.previewItems[1]).toEqual({ token: "2", previewText: "Beta", isFile: false, filePath: null });
  });

  it("joins multi-content preview per Auto-Space setting", () => {
    act(() => {
      mockSettings.rapidRules.enabled = true;
    });
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Type 1 + 2 (Alpha + Beta)
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });

    // Auto-Space on (default) → space between text items, not a newline
    rerender();
    expect(result.current.multiPreviewText).toBe("Alpha Beta");

    // Auto-Space off → no separator between text items
    act(() => {
      mockSettings.rapidRules.enabled = false;
    });
    rerender();
    expect(result.current.multiPreviewText).toBe("AlphaBeta");

    act(() => {
      mockSettings.rapidRules.enabled = true;
    });
  });

  it("ignores separator in normal mode with no buffer and no confirmed IDs", () => {
    const { result, rerender } = renderHook(() => useQuickInsert());

    // Press + in normal mode — should be ignored
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });

    expect(result.current.quickInsertState).toBe("normal");
    expect(result.current.confirmedTokens).toEqual([]);
    expect(result.current.currentIdBuffer).toBe("");
  });
});

vi.mock("../state/HotkeySettingsContext", () => ({ useHotkeySettings: () => ({ acceptedPrefs: mockSettings }) }));
