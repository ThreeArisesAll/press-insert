import { act, renderHook } from "./testUtils";
import { beforeEach, describe, expect, it } from "vitest";
import { useComboInsert } from "../hooks/useComboInsert";
import { useQuickInsert } from "../hooks/useQuickInsert";
import { useContentDataStore } from "../store/useContentDataStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useComboStore } from "../store/useComboStore";
import type { Content } from "../types";

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  rapid_id: overrides.rapid_id,
  library_id: overrides.library_id ?? 1,
  content_type: overrides.content_type ?? "text",
  text_value: overrides.text_value ?? "Test content",
  image_path: overrides.image_path ?? null,
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? 1,
  updated_at: overrides.updated_at ?? 1,
});

const pressKey = (key: string) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
};

describe("useComboInsert Combined Preview", () => {
  beforeEach(() => {
    act(() => {
      useContentDataStore
        .getState()
        .setContents([
          createContent({ id: 1, rapid_id: 1, text_value: "Alpha", library_id: 1 }),
          createContent({ id: 2, rapid_id: 2, text_value: "Beta", library_id: 1 }),
        ]);
      useUiPreferencesStore.getState().setAutoAppendComboSpace(true);
      useLibraryStore.getState().setSelectedLibraryId(1);
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");

      useComboStore.getState().resetComboState();
    });
  });

  it("shows preview while typing a valid ID and keeps it after confirmation", () => {
    const { result } = renderHook(() => useComboInsert());

    act(() => {
      pressKey("-");
    });

    act(() => {
      pressKey("1");
    });

    expect(result.current.comboState).toBe("combo-input");
    expect(result.current.currentIdBuffer).toBe("1");
    expect(result.current.previewText).toBe("Alpha");

    act(() => {
      pressKey("+");
    });

    expect(result.current.selectedIds).toEqual([1]);
    expect(result.current.currentIdBuffer).toBe("");
    expect(result.current.previewText).toBe("Alpha");
  });

  it("keeps preview in sync after each subsequent + confirmation", () => {
    const { result } = renderHook(() => useComboInsert());

    act(() => {
      pressKey("-");
    });

    act(() => {
      pressKey("1");
    });

    act(() => {
      pressKey("+");
    });

    expect(result.current.previewText).toBe("Alpha");

    act(() => {
      pressKey("2");
    });

    act(() => {
      pressKey("+");
    });

    expect(result.current.selectedIds).toEqual([1, 2]);
    expect(result.current.previewText).toBe("Alpha Beta");
  });

  it("resolves Rapid IDs globally across libraries", () => {
    act(() => {
      useContentDataStore
        .getState()
        .setContents([
          createContent({ id: 1, rapid_id: 1, text_value: "Alpha", library_id: 1 }),
          createContent({ id: 2, rapid_id: 9, text_value: "Cross Library", library_id: 2 }),
        ]);
      useLibraryStore.getState().setSelectedLibraryId(1);
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useComboStore.getState().resetComboState();
    });

    const { result } = renderHook(() => useComboInsert());

    act(() => {
      pressKey("-");
    });

    act(() => {
      pressKey("9");
    });

    act(() => {
      pressKey("+");
    });

    expect(result.current.selectedIds).toEqual([9]);
    expect(result.current.previewText).toBe("Cross Library");
    expect(result.current.error).toBeNull();
  });

  it("keeps the first digit in combo mode when - and a number are pressed back to back", () => {
    const { result } = renderHook(() => ({ combo: useComboInsert(), quick: useQuickInsert() }));

    act(() => {
      pressKey("-");
      pressKey("1");
    });

    expect(useInputModeStore.getState().inputMode).toBe("combo");
    expect(result.current.combo.comboState).toBe("combo-input");
    expect(result.current.combo.currentIdBuffer).toBe("1");
    expect(useInputModeStore.getState().inputBuffer).toBe("");
    expect(result.current.quick.state).toBe("idle");
  });

  it("does not let combo mode activate while quick insert input is already active", () => {
    const { result } = renderHook(() => ({ combo: useComboInsert(), quick: useQuickInsert() }));

    act(() => {
      pressKey("1");
      pressKey("-");
    });

    expect(useInputModeStore.getState().inputMode).toBe("locate");
    expect(useInputModeStore.getState().inputBuffer).toBe("1");
    expect(result.current.combo.comboState).toBe("normal");
    expect(result.current.combo.currentIdBuffer).toBe("");
    expect(result.current.quick.inputBuffer).toBe("1");
  });
});
