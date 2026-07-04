import { asContentId, asLibraryId } from "../types";
import { act, renderHook } from "./testUtils";
import { beforeEach, describe, expect, it } from "vitest";
import { useComboInsert } from "../hooks/useComboInsert";
import { useQuickInsert } from "../hooks/useQuickInsert";
import { useContentDataStore } from "../store/useContentDataStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useComboStore } from "../store/useComboStore";
import { useQuickInsertStore } from "../store/useQuickInsertStore";
import { createContent } from "./helpers/contentFactory";

const pressKey = (key: string) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
};

describe("useComboInsert Combined Preview", () => {
  beforeEach(() => {
    act(() => {
      useContentDataStore
        .getState()
        .setContents([
          createContent({
            id: asContentId(1),
            rapid_id: asContentId(1),
            text_value: "Alpha",
            library_id: asLibraryId(1),
          }),
          createContent({
            id: asContentId(2),
            rapid_id: asContentId(2),
            text_value: "Beta",
            library_id: asLibraryId(1),
          }),
        ]);
      useUiPreferencesStore.getState().setAutoAppendComboSpace(true);
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useInputModeStore.getState().setIsLocateMode(false);

      useComboStore.getState().resetComboState();
      useQuickInsertStore.getState().returnToNormal();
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
          createContent({
            id: asContentId(1),
            rapid_id: asContentId(1),
            text_value: "Alpha",
            library_id: asLibraryId(1),
          }),
          createContent({
            id: asContentId(2),
            rapid_id: asContentId(9),
            text_value: "Cross Library",
            library_id: asLibraryId(2),
          }),
        ]);
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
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
    expect(result.current.quick.quickInsertState).toBe("normal");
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
    expect(result.current.quick.currentIdBuffer).toBe("1");
  });

  describe("displayCount", () => {
    it("is 0 before entering combo mode", () => {
      const { result } = renderHook(() => useComboInsert());

      expect(result.current.comboState).toBe("normal");
      expect(result.current.displayCount).toBe(0);
    });

    it("includes the pending item while typing a valid Rapid ID", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      expect(result.current.displayCount).toBe(0);

      act(() => {
        pressKey("1");
      });

      expect(result.current.comboState).toBe("combo-input");
      expect(result.current.selectedIds).toEqual([]);
      expect(result.current.displayCount).toBe(1);
    });

    it("does not include a pending item when the typed ID is invalid", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      act(() => {
        pressKey("9");
      });

      expect(result.current.comboState).toBe("combo-input");
      expect(result.current.currentIdBuffer).toBe("9");
      expect(result.current.displayCount).toBe(0);
    });

    it("equals selectedIds.length after confirming the pending item", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      act(() => {
        pressKey("1");
      });

      expect(result.current.displayCount).toBe(1);

      act(() => {
        pressKey("+");
      });

      expect(result.current.selectedIds).toEqual([1]);
      expect(result.current.displayCount).toBe(1);
    });

    it("accumulates confirmed + pending across multiple entries", () => {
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

      expect(result.current.displayCount).toBe(1);

      act(() => {
        pressKey("2");
      });

      expect(result.current.selectedIds).toEqual([1]);
      expect(result.current.displayCount).toBe(2);

      act(() => {
        pressKey("+");
      });

      expect(result.current.selectedIds).toEqual([1, 2]);
      expect(result.current.displayCount).toBe(2);
    });
  });
});
