import React from "react";
import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asContentId, asLibraryId, type Content } from "../types";
import { createContent } from "./helpers/contentFactory";
import {
  NARROW_SPLIT_LOCK_WIDTH_PX,
  UI_LAYOUT_MODE_SETTING_KEY,
  isSplitWidthAllowed,
  parseUiLayoutMode,
  resolveEffectiveLayoutMode,
} from "../utils/layoutMode";
import { detectColorSwatch } from "../utils/colorSwatch";
import { extractPinyinInitials, matchesTextOrPinyin } from "../utils/pinyinMatch";
import { filterContentsForSearch } from "../utils/contentSearch";
import { resolveNavigationTarget } from "../components/ContentList/keyboardNavigation";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { useModalStore } from "../store/useModalStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLayoutModeSync } from "../hooks/useLayoutModeSync";
import { QuickSettingsBar } from "../components/QuickSettingsBar";
import { TextPreview } from "../components/ContentList/TextPreview";
import { RapidAliasInlineEditor } from "../components/ContentList/RapidAliasInlineEditor";
import { MultiSelectionChordBar } from "../components/MultiSelectionChordBar";
import { ContentList } from "../components/ContentList/ContentList";
import { LibraryManagementBar } from "../components/LibraryManagementBar";
import { beginContentDrag, endContentDrag } from "../utils/dragTransfer";

const mockInvoke = vi.fn();
const mockExecuteOrderedContentInsert = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
  convertFileSrc: (path: string) => path,
}));

vi.mock("../state/HotkeySettingsContext", () => ({
  useHotkeySettings: () => ({
    prefs: {
      hotkey: { mode: "toggle" },
      translationHotkey: { modifiers: ["CmdOrCtrl", "Shift"], primary: "T" },
      translationTargetLanguage: "",
    },
    updatePrefs: vi.fn(),
  }),
}));

vi.mock("../utils/sound", () => ({ playSound: vi.fn() }));

vi.mock("../utils/insertExecution", () => ({
  executeOrderedContentInsert: (...args: unknown[]) => mockExecuteOrderedContentInsert(...args),
}));

vi.mock("../components/ScrollEdgeIndicators", () => ({ ScrollEdgeIndicators: () => null }));

function resetStores() {
  useUiPreferencesStore.setState({
    theme: "light",
    layoutMode: "single",
    windowBehavior: "normal",
    autoAppendMultiTokenSpace: true,
    contentItemTooltipEnabled: false,
    soundEnabled: true,
    contentSortMode: "manual",
    contentSortDirection: "asc",
    quickSettingsBarVisible: true,
  });
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
  useSelectionStore.getState().clearSelection();
  useContentUiStore.getState().clearSharedSwapContentIds();
  useContentUiStore.getState().clearTransferState();
  useModalStore.getState().closeAllModals();
  useInputModeStore.setState({ inputMode: "normal" });
  useNotificationStore.setState({ notifications: [] });
  endContentDrag();
}

describe("Track B v4 — layout mode contract & narrow auto-lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetStores();
  });

  it("parses shared pi.db ui_layout_mode values cleanly", () => {
    expect(UI_LAYOUT_MODE_SETTING_KEY).toBe("ui_layout_mode");
    expect(parseUiLayoutMode("single")).toBe("single");
    expect(parseUiLayoutMode("split")).toBe("split");
    expect(parseUiLayoutMode("TWO_PANE")).toBe("split");
    expect(parseUiLayoutMode("two-pane")).toBe("split");
    expect(parseUiLayoutMode("twopane")).toBe("split");
    expect(parseUiLayoutMode("")).toBe("single");
    expect(parseUiLayoutMode(null)).toBe("single");
    expect(parseUiLayoutMode("unknown")).toBe("single");
  });

  it("auto-locks split layout to single when container width <= 760px", () => {
    expect(NARROW_SPLIT_LOCK_WIDTH_PX).toBe(760);
    expect(isSplitWidthAllowed(760)).toBe(false);
    expect(isSplitWidthAllowed(640)).toBe(false);
    expect(isSplitWidthAllowed(761)).toBe(true);
    expect(resolveEffectiveLayoutMode("split", 760)).toBe("single");
    expect(resolveEffectiveLayoutMode("split", 761)).toBe("split");
    expect(resolveEffectiveLayoutMode("single", 1200)).toBe("single");
  });

  it("persists ui_layout_mode via set_setting and hydrates via useLayoutModeSync", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_setting") return "split";
      return undefined;
    });

    const SyncProbe = () => {
      useLayoutModeSync();
      return null;
    };

    render(<SyncProbe />);
    await waitFor(() => {
      expect(useUiPreferencesStore.getState().layoutMode).toBe("split");
    });
    expect(mockInvoke).toHaveBeenCalledWith("get_setting", { key: "ui_layout_mode" });

    act(() => {
      useUiPreferencesStore.getState().setLayoutMode("single");
    });
    expect(useUiPreferencesStore.getState().layoutMode).toBe("single");
    expect(mockInvoke).toHaveBeenCalledWith("set_setting", { input: { key: "ui_layout_mode", value: "single" } });
  });

  it("renders QuickSettingsBar Single | Split rocker and locks Split on narrow width", () => {
    mockInvoke.mockResolvedValue(undefined);

    const { rerender } = render(
      <QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} containerWidth={960} />,
    );

    const toggle = screen.getByTestId("layout-mode-toggle");
    const splitBtn = screen.getByTestId("layout-mode-split");
    expect(toggle.getAttribute("data-effective-layout")).toBe("single");

    fireEvent.click(splitBtn);
    expect(useUiPreferencesStore.getState().layoutMode).toBe("split");
    expect(toggle.getAttribute("data-effective-layout")).toBe("split");

    rerender(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} containerWidth={760} />);
    expect(screen.getByTestId("layout-mode-toggle").getAttribute("data-effective-layout")).toBe("single");
    expect(screen.getByTestId("layout-mode-split").getAttribute("aria-disabled")).toBe("true");
  });
});

describe("Track B v4 — 2-column split card grid, 2D keyboard navigation & drag-and-drop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    resetStores();
  });

  it("computes 2D grid navigation indices cleanly when columns = 2", () => {
    expect(resolveNavigationTarget(0, "right", 5, 10, 2)).toBe(1);
    expect(resolveNavigationTarget(1, "left", 5, 10, 2)).toBe(0);
    expect(resolveNavigationTarget(0, "next", 5, 10, 2)).toBe(2);
    expect(resolveNavigationTarget(2, "next", 5, 10, 2)).toBe(4);
    expect(resolveNavigationTarget(4, "next", 5, 10, 2)).toBe(0);
    expect(resolveNavigationTarget(1, "next", 5, 10, 2)).toBe(3);
    expect(resolveNavigationTarget(3, "next", 5, 10, 2)).toBe(1);
    expect(resolveNavigationTarget(1, "prev", 5, 10, 2)).toBe(3);
  });

  it("renders 2-column CSS grid in split mode at 920px and falls back to single at 760px", () => {
    const contents: Content[] = [
      createContent({ id: asContentId(1), position: 0, text_value: "Card A" }),
      createContent({ id: asContentId(2), position: 1, text_value: "Card B" }),
      createContent({ id: asContentId(3), position: 2, text_value: "Card C" }),
      createContent({ id: asContentId(4), position: 3, text_value: "Card D" }),
    ];
    useUiPreferencesStore.setState({ layoutMode: "split" });
    useContentDataStore.setState({ contents, selectedContentId: asContentId(1), focusContentId: asContentId(1) });
    useSelectionStore.getState().setSelectedContentIds([asContentId(1)], "content-list");

    const { rerender } = render(
      <ContentList contents={contents} libraryId={asLibraryId(1)} height={500} containerWidth={920} />,
    );

    const gridInner = screen.getByTestId("content-grid-split-inner");
    expect(gridInner.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    expect(screen.getByTestId("card-optical-reticle")).toBeTruthy();

    // 2D keyboard nav: ArrowRight 1 -> 2, ArrowDown 2 -> 4, ArrowLeft 4 -> 3, ArrowUp 3 -> 1
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(useContentDataStore.getState().selectedContentId).toBe(2);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(useContentDataStore.getState().selectedContentId).toBe(4);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    });
    expect(useContentDataStore.getState().selectedContentId).toBe(3);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    });
    expect(useContentDataStore.getState().selectedContentId).toBe(1);

    // Narrow lock at <= 760px switches cleanly back to single column
    rerender(<ContentList contents={contents} libraryId={asLibraryId(1)} height={500} containerWidth={760} />);
    expect(screen.queryByTestId("content-grid-split")).toBeNull();
    expect(screen.getByTestId("content-list-container").getAttribute("data-layout-mode")).toBe("single");
  });

  it("supports drag-and-drop card reorder in split grid and cross-library drop on library tab", async () => {
    const contents: Content[] = [
      createContent({ id: asContentId(10), library_id: asLibraryId(1), position: 0, text_value: "Alpha" }),
      createContent({ id: asContentId(20), library_id: asLibraryId(1), position: 1, text_value: "Beta" }),
    ];
    useUiPreferencesStore.setState({ layoutMode: "split" });
    useContentDataStore.setState({ contents, selectedContentId: null, focusContentId: null });

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={400} containerWidth={900} />);

    const card10 = document.querySelector('[data-content-id="10"]') as HTMLElement;
    const card20 = document.querySelector('[data-content-id="20"]') as HTMLElement;
    expect(card10).toBeTruthy();
    expect(card20).toBeTruthy();

    fireEvent.dragStart(card10);
    fireEvent.dragOver(card20);
    await act(async () => {
      fireEvent.drop(card20);
    });

    const updated = useContentDataStore.getState().contents;
    expect(updated.find((c) => c.id === 10)?.position).toBe(1);
    expect(updated.find((c) => c.id === 20)?.position).toBe(0);
    expect(mockInvoke).toHaveBeenCalledWith("update_contents_positions", {
      input: {
        library_id: 1,
        positions: [
          { id: 10, position: 1 },
          { id: 20, position: 0 },
        ],
      },
    });

    // Cross-library drop onto LibraryManagementBar tab
    const onDropContentsToLibrary = vi.fn();
    render(
      <LibraryManagementBar
        libraries={[
          { id: "1", name: "Source", contentCount: 2 },
          { id: "2", name: "Target", contentCount: 0 },
        ]}
        selectedLibraryId="1"
        onSelectLibrary={vi.fn()}
        onDropContentsToLibrary={onDropContentsToLibrary}
      />,
    );

    beginContentDrag(undefined, [asContentId(10)], asLibraryId(1));
    const targetTab = document.querySelector('[data-library-item="2"]') as HTMLElement;
    fireEvent.dragOver(targetTab);
    expect(targetTab.getAttribute("data-drop-target")).toBe("true");
    fireEvent.drop(targetTab);
    expect(onDropContentsToLibrary).toHaveBeenCalledWith([10], "2");
  });
});

describe("Track B v4 — MultiSelectionChordBar, inline alias, color swatch & Pinyin search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockExecuteOrderedContentInsert.mockResolvedValue(undefined);
    resetStores();
  });

  it("shows MultiSelectionChordBar only for >= 2 selected items and inserts in exact order", async () => {
    const itemA = createContent({ id: asContentId(1), rapid_id: 1, rapid_alias: "intro", text_value: "Hello" });
    const itemB = createContent({ id: asContentId(2), rapid_id: 2, rapid_alias: null, text_value: "World" });
    const byId = new Map([
      [itemA.id, itemA],
      [itemB.id, itemB],
    ]);

    const { rerender } = render(
      <MultiSelectionChordBar
        selectedContentIds={[asContentId(1)]}
        selectionScope="content-list"
        contentsById={byId}
      />,
    );
    expect(screen.queryByTestId("multi-selection-chord-bar")).toBeNull();

    rerender(
      <MultiSelectionChordBar
        selectedContentIds={[asContentId(2), asContentId(1)]}
        selectionScope="content-list"
        contentsById={byId}
      />,
    );
    expect(screen.getByTestId("multi-selection-chord-bar")).toBeTruthy();
    expect(screen.getByTestId("chord-chip-2").textContent).toContain("#1");
    expect(screen.getByTestId("chord-chip-1").textContent).toContain("#2");
    expect(screen.getByTestId("chord-chip-1").textContent).toContain("--intro");

    fireEvent.click(screen.getByTestId("chord-insert-button"));
    await waitFor(() => {
      expect(mockExecuteOrderedContentInsert).toHaveBeenCalledWith([itemB, itemA]);
    });
  });

  it("edits rapid_alias inline, validates errors, and persists via update_content_rapid_alias", async () => {
    const item = createContent({ id: asContentId(7), rapid_alias: "old_tag", text_value: "Sample" });
    useContentDataStore.setState({ contents: [item] });

    mockInvoke.mockImplementation(async (cmd: string, args: { input: { rapid_alias: string | null } }) => {
      if (cmd === "update_content_rapid_alias") {
        return { ...item, rapid_alias: args.input.rapid_alias, updated_at: 999 };
      }
      return undefined;
    });

    render(<RapidAliasInlineEditor content={item} isSelected={false} />);

    // Click existing --old_tag pill
    fireEvent.click(screen.getByTestId("inline-alias-pill"));
    const input = screen.getByTestId("inline-alias-input") as HTMLInputElement;
    expect(input.value).toBe("old_tag");

    // Invalid (digits only) rejects and does not call backend
    fireEvent.change(input, { target: { value: "12345" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(useNotificationStore.getState().notifications.length).toBe(1);

    // Valid alias commits via backend and updates store
    fireEvent.click(screen.getByTestId("inline-alias-pill"));
    const input2 = screen.getByTestId("inline-alias-input") as HTMLInputElement;
    fireEvent.change(input2, { target: { value: "brand_red" } });
    fireEvent.keyDown(input2, { key: "Enter" });

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_alias", {
        input: { id: 7, rapid_alias: "brand_red" },
      });
    });
    expect(useContentDataStore.getState().contents[0].rapid_alias).toBe("brand_red");
  });

  it("detects HEX/RGB color values and renders a sharp 0px square color swatch preview", () => {
    const hexSwatch = detectColorSwatch("#C23B22");
    expect(hexSwatch).not.toBeNull();
    expect(hexSwatch?.canonicalHex).toBe("#C23B22");
    expect(hexSwatch?.detailSpec).toBe("rgb(194, 59, 34)");

    const shortSwatch = detectColorSwatch("#fff");
    expect(shortSwatch?.canonicalHex).toBe("#FFFFFF");

    const rgbaSwatch = detectColorSwatch("rgba(194, 59, 34, 0.5)");
    expect(rgbaSwatch?.canonicalHex).toBe("#C23B2280");
    expect(detectColorSwatch("not a color")).toBeNull();

    const colorItem = createContent({ id: asContentId(33), text_value: "#C23B22" });
    render(<TextPreview content={colorItem} isSelected={false} />);
    const swatchEl = screen.getByTestId("color-swatch-square");
    expect(swatchEl.className).toContain("rounded-none");
    expect(screen.getByText("#C23B22")).toBeTruthy();
    expect(screen.getByText("rgb(194, 59, 34)")).toBeTruthy();
  });

  it("matches Chinese Pinyin initials offline in both matcher and filterContentsForSearch", () => {
    expect(extractPinyinInitials("发布会开场白")).toContain("fb");
    expect(matchesTextOrPinyin("发布会开场白", "fb")).toBe(true);
    expect(matchesTextOrPinyin("发票抬头", "fp")).toBe(true);
    expect(matchesTextOrPinyin("剪贴板历史", "jtb")).toBe(true);
    expect(matchesTextOrPinyin("发布会开场白", "xyz")).toBe(false);

    const contents: Content[] = [
      createContent({ id: asContentId(1), text_value: "发布会开场白：欢迎各位莅临" }),
      createContent({ id: asContentId(2), text_value: "Quarterly English Report", note_text: "财务发票说明" }),
      createContent({ id: asContentId(3), text_value: "Unrelated Snippet" }),
    ];

    const libraryNamesById = new Map<number, string>([[1, "默认库"]]);

    const fbResults = filterContentsForSearch(
      contents,
      {
        query: "fb",
        scope: "current",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
        matchRapidId: false,
        matchRapidAlias: false,
        matchNote: true,
      },
      libraryNamesById,
    );
    expect(fbResults.map((c) => c.id)).toEqual([1]);

    const fpResults = filterContentsForSearch(
      contents,
      {
        query: "cwfp",
        scope: "current",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
        matchRapidId: false,
        matchRapidAlias: false,
        matchNote: true,
      },
      libraryNamesById,
    );
    expect(fpResults.map((c) => c.id)).toEqual([2]);
  });
});
