/**
 * Tests for the Cmd/Ctrl + S shortcut wired up in useGlobalAppShortcuts.
 *
 * Verifies that pressing Cmd/Ctrl + S:
 * - Dispatches a `content-list:activate-swap` custom event tagged with the
 *   current view's scope when the current view has a selection
 * - Does NOT dispatch the event when no items are selected in the current
 *   view, or when the selection belongs to a different scope
 * - Does NOT fire while a modal is open
 * - Ignores Shift-modified variants (reserved for future use)
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { useGlobalAppShortcuts } from "../hooks/useGlobalAppShortcuts";
import { useContentDataStore } from "../store/useContentDataStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useModalStore } from "../store/useModalStore";
import { useSelectionStore } from "../store/useSelectionStore";
import type { Content } from "../types";

let globalKeydownHandler: ((event: KeyboardEvent) => void) | null = null;
let capturedEventDetail: { source?: string } | null = null;

vi.mock("../hooks/useGlobalKeydown", () => ({
  useGlobalKeydown: (handler: (event: KeyboardEvent) => void) => {
    globalKeydownHandler = handler;
  },
  stopGlobalKeydownDispatch: vi.fn(),
}));

const createMockKeyEvent = (overrides: Partial<KeyboardEvent> = {}): KeyboardEvent =>
  ({
    key: "s",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    cancelBubble: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    target: null,
    ...overrides,
  }) as unknown as KeyboardEvent;

function makeContent(overrides: Partial<Content> = {}): Content {
  return {
    id: overrides.id ?? 1,
    rapid_id: overrides.rapid_id ?? overrides.id ?? 1,
    library_id: overrides.library_id ?? 1,
    content_type: overrides.content_type ?? "text",
    text_value: overrides.text_value ?? `content-${overrides.id ?? 1}`,
    image_path: overrides.image_path ?? null,
    video_path: overrides.video_path ?? null,
    audio_path: overrides.audio_path ?? null,
    note_text: overrides.note_text ?? null,
    tags: overrides.tags ?? [],
    is_starred: overrides.is_starred ?? false,
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

interface RenderShortcutOptions {
  isSearchActive?: boolean;
  contents?: Content[];
  currentLibraryContentIds?: number[];
  sortedSearchResults?: Content[];
  selectedIds?: number[];
  selectionScope?: "content-list" | "search-results";
}

function renderShortcut(options: RenderShortcutOptions = {}) {
  const isSearchActive = options.isSearchActive ?? false;
  const contents = options.contents ?? [makeContent({ id: 1 }), makeContent({ id: 2 })];
  const currentLibraryContentIds = options.currentLibraryContentIds ?? contents.map((c) => c.id);
  const sortedSearchResults = options.sortedSearchResults ?? contents;

  renderHook(() =>
    useGlobalAppShortcuts({
      isLicenseManagerOpen: false,
      openCreateLibraryModal: vi.fn(),
      openCreateContentModal: vi.fn(),
      closeLicenseManager: vi.fn(),
      isSearchActive,
      sortedSearchResults,
      currentLibraryContentIds,
    }),
  );

  if (options.selectedIds !== undefined) {
    useSelectionStore.getState().selectAll(options.selectedIds, options.selectionScope ?? "content-list");
  }
}

describe("useGlobalAppShortcuts — Cmd/Ctrl + S activates swap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalKeydownHandler = null;
    capturedEventDetail = null;
    useContentDataStore.setState({ contents: [], selectedContentId: null });
    useInputModeStore.setState({ inputMode: "normal" });
    useSelectionStore.getState().clearSelection();
    useModalStore.getState().closeAllModals();

    window.addEventListener("content-list:activate-swap", captureEvent);
  });

  afterEach(() => {
    window.removeEventListener("content-list:activate-swap", captureEvent);
  });

  function captureEvent(event: Event) {
    capturedEventDetail = ((event as CustomEvent<{ source?: string }>).detail ?? null) as { source?: string } | null;
  }

  it("dispatches the swap-activate event with content-list scope when items are selected in the library view", () => {
    const contents = [makeContent({ id: 1 }), makeContent({ id: 2 })];
    renderShortcut({ contents, currentLibraryContentIds: [1, 2], selectedIds: [1] });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "s", metaKey: true }));
    });

    expect(capturedEventDetail).toEqual({ source: "content-list" });
  });

  it("dispatches the swap-activate event with search-results scope when in search view", () => {
    const contents = [makeContent({ id: 1 }), makeContent({ id: 2 })];
    renderShortcut({
      isSearchActive: true,
      contents,
      sortedSearchResults: contents,
      selectedIds: [1],
      selectionScope: "search-results",
    });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "s", metaKey: true }));
    });

    expect(capturedEventDetail).toEqual({ source: "search-results" });
  });

  it("also responds to Ctrl + S on non-macOS platforms", () => {
    const contents = [makeContent({ id: 1 })];
    renderShortcut({ contents, currentLibraryContentIds: [1], selectedIds: [1] });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "s", ctrlKey: true }));
    });

    expect(capturedEventDetail).toEqual({ source: "content-list" });
  });

  it("does nothing when the current view has no selection", () => {
    const contents = [makeContent({ id: 1 })];
    renderShortcut({ contents, currentLibraryContentIds: [1] });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "s", metaKey: true }));
    });

    expect(capturedEventDetail).toBeNull();
  });

  it("does nothing when the selection belongs to a different scope", () => {
    const contents = [makeContent({ id: 1 })];
    renderShortcut({
      isSearchActive: false,
      contents,
      currentLibraryContentIds: [1],
      selectedIds: [1],
      selectionScope: "search-results",
    });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "s", metaKey: true }));
    });

    expect(capturedEventDetail).toBeNull();
  });

  it("does nothing when a modal is open", () => {
    const contents = [makeContent({ id: 1 })];
    useModalStore.getState().openCreateContentModal();
    renderShortcut({ contents, currentLibraryContentIds: [1], selectedIds: [1] });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "s", metaKey: true }));
    });

    expect(capturedEventDetail).toBeNull();
    useModalStore.getState().closeAllModals();
  });

  it("ignores Shift + Cmd/Ctrl + S (reserved variant)", () => {
    const contents = [makeContent({ id: 1 })];
    renderShortcut({ contents, currentLibraryContentIds: [1], selectedIds: [1] });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "S", metaKey: true, shiftKey: true }));
    });

    expect(capturedEventDetail).toBeNull();
  });

  it("does nothing on plain 's' keypress (no modifier)", () => {
    const contents = [makeContent({ id: 1 })];
    renderShortcut({ contents, currentLibraryContentIds: [1], selectedIds: [1] });

    act(() => {
      globalKeydownHandler!(createMockKeyEvent({ key: "s" }));
    });

    expect(capturedEventDetail).toBeNull();
  });
});
