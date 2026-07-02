import { asContentId, asLibraryId } from "../types";
import { act } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContent } from "./helpers/contentFactory";
import { useComboStore, type ComboResult } from "../store/useComboStore";

function makeComboResult(overrides: Partial<ComboResult> = {}): ComboResult {
  return { text: "test", templateText: "test", contentIds: [1], parts: [{ kind: "text", text: "test" }], ...overrides };
}

describe("useComboStore", () => {
  beforeEach(() => {
    act(() => {
      useComboStore.getState().resetComboState();
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ========================================================================
  // State Transitions
  // ========================================================================

  describe("state transitions", () => {
    it("activates combo mode", () => {
      act(() => {
        useComboStore.getState().activateComboMode();
      });

      expect(useComboStore.getState().comboState).toBe("combo-input");
      expect(useComboStore.getState().selectedIds).toEqual([]);
      expect(useComboStore.getState().comboItems).toEqual([]);
      expect(useComboStore.getState().comboResult).toBeNull();
      expect(useComboStore.getState().error).toBeNull();
    });

    it("exits combo mode and resets all state", () => {
      act(() => {
        const store = useComboStore.getState();
        store.activateComboMode();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "A" }));
      });

      act(() => {
        useComboStore.getState().exitComboMode();
      });

      const state = useComboStore.getState();
      expect(state.comboState).toBe("normal");
      expect(state.selectedIds).toEqual([]);
      expect(state.comboItems).toEqual([]);
      expect(state.comboResult).toBeNull();
      expect(state.error).toBeNull();
    });

    it("enters assemble state with a pre-built combo result", () => {
      const comboResult = makeComboResult({ text: "Alpha Beta", contentIds: [1, 2] });

      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "Alpha" }));
        store.addSelectedId(2, createContent({ id: asContentId(2), text_value: "Beta" }));
        store.enterAssembleState(comboResult);
      });

      const state = useComboStore.getState();
      expect(state.comboState).toBe("assemble");
      expect(state.comboResult).toBe(comboResult);
      expect(state.isInserting).toBe(false);
      expect(state.error).toBeNull();
    });

    it("shows validation error when entering assemble state without selection", () => {
      act(() => {
        useComboStore.getState().enterAssembleState(makeComboResult());
      });

      const state = useComboStore.getState();
      expect(state.comboState).toBe("normal");
      expect(state.error).toEqual({ key: "comboIndicator.notFound" });
    });

    it("enters insert state", () => {
      act(() => {
        useComboStore.getState().activateComboMode();
      });

      act(() => {
        useComboStore.getState().enterInsertState();
      });

      expect(useComboStore.getState().comboState).toBe("insert");
      expect(useComboStore.getState().isInserting).toBe(true);
      expect(useComboStore.getState().error).toBeNull();
    });

    it("returns to normal state", () => {
      act(() => {
        useComboStore.getState().activateComboMode();
      });

      act(() => {
        useComboStore.getState().returnToNormal();
      });

      expect(useComboStore.getState().comboState).toBe("normal");
    });

    it("returns to combo input from assemble state", () => {
      const comboResult = makeComboResult();

      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "A" }));
        store.enterAssembleState(comboResult);
      });

      act(() => {
        useComboStore.getState().returnToComboInput();
      });

      const state = useComboStore.getState();
      expect(state.comboState).toBe("combo-input");
      expect(state.isInserting).toBe(false);
      expect(state.error).toBeNull();
    });
  });

  // ========================================================================
  // ID Management
  // ========================================================================

  describe("ID management", () => {
    it("adds selected ID with content", () => {
      act(() => {
        useComboStore.getState().addSelectedId(1, createContent({ id: asContentId(1), text_value: "Hello" }));
      });

      const state = useComboStore.getState();
      expect(state.selectedIds).toEqual([1]);
      expect(state.comboItems).toHaveLength(1);
      expect(state.comboItems[0].id).toBe(1);
      expect(state.comboItems[0].preview).toBe("Hello");
      expect(state.comboItems[0].isFile).toBe(false);
      expect(state.comboState).toBe("combo-input");
      expect(state.error).toBeNull();
    });

    it("adds selected ID without content", () => {
      act(() => {
        useComboStore.getState().addSelectedId(5);
      });

      const state = useComboStore.getState();
      expect(state.selectedIds).toEqual([5]);
      expect(state.comboItems[0].content).toBeNull();
      expect(state.comboItems[0].isFile).toBe(false);
      expect(state.comboItems[0].preview).toBe("");
    });

    it("adds file content as isFile=true", () => {
      act(() => {
        useComboStore
          .getState()
          .addSelectedId(
            1,
            createContent({ id: asContentId(1), content_type: "file", text_value: null, file_path: "/tmp/img.png" }),
          );
      });

      expect(useComboStore.getState().comboItems[0].isFile).toBe(true);
      expect(useComboStore.getState().comboItems[0].preview).toBe("[File]");
    });

    it("adds URL content as text-like with url_value preview", () => {
      act(() => {
        useComboStore
          .getState()
          .addSelectedId(
            1,
            createContent({
              id: asContentId(1),
              content_type: "url",
              text_value: null,
              url_value: "https://example.com",
            }),
          );
      });

      expect(useComboStore.getState().comboItems[0].isFile).toBe(false);
      expect(useComboStore.getState().comboItems[0].preview).toBe("https://example.com");
    });

    it("removes last selected ID", () => {
      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "A" }));
        store.addSelectedId(2, createContent({ id: asContentId(2), text_value: "B" }));
      });

      act(() => {
        useComboStore.getState().removeLastSelectedId();
      });

      const state = useComboStore.getState();
      expect(state.selectedIds).toEqual([1]);
      expect(state.comboItems).toHaveLength(1);
      expect(state.error).toBeNull();
    });

    it("removes specified ID by value", () => {
      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "A" }));
        store.addSelectedId(2, createContent({ id: asContentId(2), text_value: "B" }));
        store.addSelectedId(3, createContent({ id: asContentId(3), text_value: "C" }));
      });

      act(() => {
        useComboStore.getState().removeSelectedId(2);
      });

      const state = useComboStore.getState();
      expect(state.selectedIds).toEqual([1, 3]);
      expect(state.comboItems).toHaveLength(2);
      expect(state.error).toBeNull();
    });

    it("returns to normal state when the last selected id is removed", () => {
      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1) }));
        store.removeSelectedId(1);
      });

      const state = useComboStore.getState();
      expect(state.selectedIds).toEqual([]);
      expect(state.comboItems).toEqual([]);
      expect(state.comboState).toBe("normal");
    });

    it("clears all selected IDs", () => {
      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "A" }));
        store.addSelectedId(2, createContent({ id: asContentId(2), text_value: "B" }));
      });

      act(() => {
        useComboStore.getState().clearSelectedIds();
      });

      const state = useComboStore.getState();
      expect(state.selectedIds).toEqual([]);
      expect(state.comboItems).toEqual([]);
      expect(state.comboResult).toBeNull();
      expect(state.isInserting).toBe(false);
      expect(state.error).toBeNull();
    });

    it("checks if ID is selected", () => {
      act(() => {
        useComboStore.getState().addSelectedId(1, createContent({ id: asContentId(1) }));
      });

      expect(useComboStore.getState().isIdSelected(1)).toBe(true);
      expect(useComboStore.getState().isIdSelected(2)).toBe(false);
    });

    it("gets last selected ID", () => {
      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1) }));
        store.addSelectedId(2, createContent({ id: asContentId(2) }));
      });

      expect(useComboStore.getState().getLastSelectedId()).toBe(2);
    });

    it("returns null for last selected ID when empty", () => {
      expect(useComboStore.getState().getLastSelectedId()).toBeNull();
    });
  });

  // ========================================================================
  // Utility Methods
  // ========================================================================

  describe("utility methods", () => {
    it("resets combo state completely", () => {
      act(() => {
        const store = useComboStore.getState();
        store.activateComboMode();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "A" }));
        store.enterAssembleState(makeComboResult());
      });

      act(() => {
        useComboStore.getState().resetComboState();
      });

      const state = useComboStore.getState();
      expect(state.comboState).toBe("normal");
      expect(state.selectedIds).toEqual([]);
      expect(state.comboItems).toEqual([]);
      expect(state.comboResult).toBeNull();
      expect(state.isInserting).toBe(false);
      expect(state.error).toBeNull();
    });

    it("sets and clears error", () => {
      act(() => {
        useComboStore.getState().setError({ key: "test error" });
      });

      expect(useComboStore.getState().error).toEqual({ key: "test error" });
      expect(useComboStore.getState().isInserting).toBe(false);

      act(() => {
        useComboStore.getState().setError(null);
      });

      expect(useComboStore.getState().error).toBeNull();
    });

    it("counts combo items by type", () => {
      act(() => {
        const store = useComboStore.getState();
        store.addSelectedId(1, createContent({ id: asContentId(1), text_value: "A" }));
        store.addSelectedId(
          2,
          createContent({ id: asContentId(2), content_type: "file", text_value: null, file_path: "/tmp/img.png" }),
        );
        store.addSelectedId(3, createContent({ id: asContentId(3), text_value: "B" }));
      });

      expect(useComboStore.getState().getComboItemCount()).toBe(3);
      expect(useComboStore.getState().getTextItemCount()).toBe(2);
      expect(useComboStore.getState().getFileItemCount()).toBe(1);
    });
  });
});
