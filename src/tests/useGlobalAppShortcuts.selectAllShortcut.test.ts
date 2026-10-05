import { mockSettings } from "../api/_mocks";
/**
 * Tests for the Cmd/Ctrl + A shortcut wired up in useGlobalAppShortcuts.
 *
 * Uses the REAL useGlobalKeydown dispatch system (no mock) so that priority
 * arbitration between useQuickInsert (priority 60) and useGlobalAppShortcuts
 * (priority 10) is exercised end-to-end.
 *
 * Verifies that pressing Cmd/Ctrl + A:
 * - Selects all content items in the current view (content-list or search-results)
 * - Toggles off (clears selection) when all items are already selected
 * - Is NOT intercepted by useQuickInsert's alphanumeric key handler
 * - Does NOT fire while a modal is open or while an editable element is focused
 * - Ignores Shift-modified variants and plain 'a' keypresses
 * - Calls select() on focused INPUT/TEXTAREA (WKWebView doesn't do this natively)
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { useGlobalAppShortcuts } from "../hooks/useGlobalAppShortcuts";
import { useQuickInsert } from "../hooks/useQuickInsert";
import { useContentDataStore } from "../store/useContentDataStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useModalStore } from "../store/useModalStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { useQuickInsertStore } from "../store/useQuickInsertStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { createContent as makeContent } from "./helpers/contentFactory";
import type { Content, ContentId } from "../types";

// ── Tauri mocks (required by useQuickInsert) ─────────────────────────────────

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../utils/templateInsert", () => ({
  resolveTemplateValuesForTexts: vi.fn(async () => ({})),
  EMPTY_TEMPLATE_VALUES: {},
}));

// ── Helpers ──────────────────────────────────────────────────────────────────

function dispatchKey(
  key: string,
  modifiers: {
    metaKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    target?: EventTarget | null;
  } = {},
): void {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    metaKey: modifiers.metaKey ?? false,
    ctrlKey: modifiers.ctrlKey ?? false,
    shiftKey: modifiers.shiftKey ?? false,
    altKey: modifiers.altKey ?? false,
  });

  // jsdom doesn't set `target` from the constructor for KeyboardEvent;
  // override via Object.defineProperty when a custom target is needed.
  if (modifiers.target !== undefined) {
    Object.defineProperty(event, "target", { value: modifiers.target, writable: false });
  }

  act(() => {
    window.dispatchEvent(event);
  });
}

interface RenderOptions {
  isSearchActive?: boolean;
  contents?: Content[];
  currentLibraryContentIds?: ContentId[];
  sortedSearchResults?: Content[];
  selectedIds?: ContentId[];
  selectionScope?: "content-list" | "search-results";
  /** Mount useQuickInsert alongside useGlobalAppShortcuts (default: true). */
  withQuickInsert?: boolean;
}

function renderShortcuts(options: RenderOptions = {}) {
  const isSearchActive = options.isSearchActive ?? false;
  const contents = options.contents ?? [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
  const currentLibraryContentIds = options.currentLibraryContentIds ?? contents.map((c) => c.id);
  const sortedSearchResults = options.sortedSearchResults ?? contents;
  const withQuickInsert = options.withQuickInsert ?? true;

  // Seed content data store so useQuickInsert has a content index
  act(() => {
    useContentDataStore.getState().setContents(contents);
    useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
  });

  renderHook(() => {
    if (withQuickInsert) {
      useQuickInsert();
    }
    useGlobalAppShortcuts({ isSearchActive, sortedSearchResults, currentLibraryContentIds });
  });

  if (options.selectedIds !== undefined) {
    useSelectionStore
      .getState()
      .setSelectedContentIds(options.selectedIds ?? [], options.selectionScope ?? "content-list");
  }
}

function selectionSnapshot() {
  const { selectedContentIds, selectionScope } = useSelectionStore.getState();
  return { ids: selectedContentIds, scope: selectionScope, active: useContentDataStore.getState().selectedContentId };
}

function quickInsertSnapshot() {
  return {
    state: useQuickInsertStore.getState().quickInsertState,
    buffer: useInputModeStore.getState().inputBuffer,
    inputMode: useInputModeStore.getState().inputMode,
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("useGlobalAppShortcuts — Cmd/Ctrl + A select all (real dispatch)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockImplementation((command: string) => {
      if (command === "multi_token_perform_insert") {
        return Promise.resolve({ success: true, message: "ok" });
      }
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }
      return Promise.resolve(undefined);
    });

    act(() => {
      useContentDataStore.getState().setContents([]);
      useContentDataStore.getState().setSelectedContentId(null);
      useLibraryStore.getState().setSelectedLibraryId(asLibraryId(1));
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useInputModeStore.getState().setInputMode("normal");
      useSelectionStore.getState().clearSelection();
      useModalStore.getState().closeAllModals();
      useNotificationStore.getState().clear();
      useQuickInsertStore.getState().returnToNormal();
    });
  });

  afterEach(() => {
    act(() => {
      useNotificationStore.getState().clear();
      useQuickInsertStore.getState().returnToNormal();
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useSelectionStore.getState().clearSelection();
    });
  });

  // ── Priority arbitration: useQuickInsert must NOT intercept Cmd/Ctrl+A ───

  it("Cmd+A selects all content items even when useQuickInsert is mounted (priority 60 > 10)", () => {
    const contents = [
      makeContent({ id: asContentId(1), rapid_id: asContentId(1) }),
      makeContent({ id: asContentId(2), rapid_id: asContentId(2) }),
      makeContent({ id: asContentId(3), rapid_id: asContentId(3) }),
    ];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2), asContentId(3)] });

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([asContentId(1), asContentId(2), asContentId(3)]);
    expect(snap.scope).toBe("content-list");
    expect(snap.active).toBe(asContentId(1));

    // Quick Insert should NOT have entered inputting mode
    const qi = quickInsertSnapshot();
    expect(qi.state).toBe("normal");
    expect(qi.buffer).toBe("");
  });

  it("Ctrl+A selects all content items on non-macOS platforms", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });

    dispatchKey("a", { ctrlKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([asContentId(1), asContentId(2)]);
    expect(snap.scope).toBe("content-list");
  });

  it("Cmd+A selects all search results when search is active", () => {
    const results = [makeContent({ id: asContentId(10) }), makeContent({ id: asContentId(20) })];
    renderShortcuts({ isSearchActive: true, contents: results, sortedSearchResults: results });

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([asContentId(10), asContentId(20)]);
    expect(snap.scope).toBe("search-results");
    expect(snap.active).toBe(asContentId(10));
  });

  // ── Toggle off when already all selected ──────────────────────────────────

  it("Cmd+A clears the selection when all items are already selected (content-list)", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({
      contents,
      currentLibraryContentIds: [asContentId(1), asContentId(2)],
      selectedIds: [asContentId(1), asContentId(2)],
      selectionScope: "content-list",
    });
    useContentDataStore.setState({ selectedContentId: asContentId(1) });

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);
    expect(snap.scope).toBeNull();
    expect(snap.active).toBeNull();
  });

  it("Cmd+A clears the selection when all search results are already selected", () => {
    const results = [makeContent({ id: asContentId(10) }), makeContent({ id: asContentId(20) })];
    renderShortcuts({
      isSearchActive: true,
      contents: results,
      sortedSearchResults: results,
      selectedIds: [asContentId(10), asContentId(20)],
      selectionScope: "search-results",
    });
    useContentDataStore.setState({ selectedContentId: asContentId(10) });

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);
    expect(snap.scope).toBeNull();
    expect(snap.active).toBeNull();
  });

  // ── Partial selection → selects all ───────────────────────────────────────

  it("Cmd+A selects all when only a subset is currently selected", () => {
    const contents = [
      makeContent({ id: asContentId(1) }),
      makeContent({ id: asContentId(2) }),
      makeContent({ id: asContentId(3) }),
    ];
    renderShortcuts({
      contents,
      currentLibraryContentIds: [asContentId(1), asContentId(2), asContentId(3)],
      selectedIds: [asContentId(2)],
      selectionScope: "content-list",
    });
    useContentDataStore.setState({ selectedContentId: asContentId(2) });

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([asContentId(1), asContentId(2), asContentId(3)]);
    expect(snap.scope).toBe("content-list");
  });

  // ── Quick Insert still works for plain alphanumeric keys (no modifier) ────

  it("plain '1' key still enters Quick Insert mode (fix does not break normal behavior)", () => {
    const contents = [makeContent({ id: asContentId(1), rapid_id: asContentId(1) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1)] });

    dispatchKey("1");

    const qi = quickInsertSnapshot();
    expect(qi.state).toBe("inputting");
    expect(qi.buffer).toBe("1");
    expect(qi.inputMode).toBe("locate");
  });

  it("plain 'a' key still enters Quick Insert mode", () => {
    const contents = [makeContent({ id: asContentId(1), rapid_id: asContentId(1) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1)] });

    dispatchKey("a");

    const qi = quickInsertSnapshot();
    expect(qi.state).toBe("inputting");
    expect(qi.buffer).toBe("a");
  });

  // ── Negative cases ────────────────────────────────────────────────────────

  it("does nothing when a modal is open", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });
    useModalStore.getState().openModal("createContent");

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);
    expect(snap.scope).toBeNull();
    useModalStore.getState().closeAllModals();
  });

  it("ignores Shift + Cmd + A", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });

    dispatchKey("A", { metaKey: true, shiftKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);
  });

  it("does nothing on plain 'a' keypress for selection (Quick Insert consumes it)", () => {
    const contents = [makeContent({ id: asContentId(1), rapid_id: asContentId(1) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1)] });

    dispatchKey("a");

    // Selection should NOT change — 'a' enters Quick Insert, not select-all
    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);
  });

  it("does not trigger when an editable element (INPUT) is focused", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });

    const input = document.createElement("input");
    document.body.appendChild(input);

    dispatchKey("a", { metaKey: true, target: input });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);

    document.body.removeChild(input);
  });

  it("does nothing when the current view has no content items", () => {
    renderShortcuts({ contents: [], currentLibraryContentIds: [] });

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);
    expect(snap.scope).toBeNull();
  });

  it("does nothing when search is active but yields no results", () => {
    renderShortcuts({ isSearchActive: true, contents: [], sortedSearchResults: [] });

    dispatchKey("a", { metaKey: true });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);
  });

  // ── Text-input select() (WKWebView fix) ───────────────────────────────────
  //
  // macOS WKWebView doesn't perform Cmd+A selectAll in text inputs without
  // a "Select All" menu item. Adding one makes macOS consume the event before
  // JS can run the custom select-all-content handler. The fix: manually call
  // select() on INPUT/TEXTAREA in the global keydown handler.

  it("Cmd+A calls select() on focused INPUT element", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });

    const input = document.createElement("input");
    document.body.appendChild(input);
    const selectSpy = vi.spyOn(input, "select");

    dispatchKey("a", { metaKey: true, target: input });

    expect(selectSpy).toHaveBeenCalledTimes(1);

    // Content selection should NOT fire
    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);

    selectSpy.mockRestore();
    document.body.removeChild(input);
  });

  it("Ctrl+A calls select() on focused TEXTAREA element", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });

    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    const selectSpy = vi.spyOn(textarea, "select");

    dispatchKey("a", { ctrlKey: true, target: textarea });

    expect(selectSpy).toHaveBeenCalledTimes(1);

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);

    selectSpy.mockRestore();
    document.body.removeChild(textarea);
  });

  it("Cmd+A calls select() on INPUT even when a modal is open", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });
    useModalStore.getState().openModal("createContent");

    const input = document.createElement("input");
    document.body.appendChild(input);
    const selectSpy = vi.spyOn(input, "select");

    dispatchKey("a", { metaKey: true, target: input });

    expect(selectSpy).toHaveBeenCalledTimes(1);

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([]);

    useModalStore.getState().closeAllModals();
    selectSpy.mockRestore();
    document.body.removeChild(input);
  });

  it("Cmd+A falls through to selectAllContent when target is not a text element", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });

    const div = document.createElement("div");
    document.body.appendChild(div);

    dispatchKey("a", { metaKey: true, target: div });

    const snap = selectionSnapshot();
    expect(snap.ids).toEqual([asContentId(1), asContentId(2)]);

    document.body.removeChild(div);
  });

  it("Shift+Cmd+A does not call select() on INPUT", () => {
    const contents = [makeContent({ id: asContentId(1) }), makeContent({ id: asContentId(2) })];
    renderShortcuts({ contents, currentLibraryContentIds: [asContentId(1), asContentId(2)] });

    const input = document.createElement("input");
    document.body.appendChild(input);
    const selectSpy = vi.spyOn(input, "select");

    dispatchKey("A", { metaKey: true, shiftKey: true, target: input });

    expect(selectSpy).not.toHaveBeenCalled();

    selectSpy.mockRestore();
    document.body.removeChild(input);
  });
});

vi.mock("../state/HotkeySettingsContext", () => ({ useHotkeySettings: () => ({ acceptedPrefs: mockSettings }) }));
