import React from "react";
import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asContentId, asLibraryId, type Content } from "../types";
import { createContent, createLibrary } from "./helpers/contentFactory";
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
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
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
import { AppShell } from "../AppShell";
import { beginContentDrag, endContentDrag } from "../utils/dragTransfer";

const mockInvoke = vi.fn();
const mockExecuteOrderedContentInsert = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
  convertFileSrc: (path: string) => path,
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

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

vi.mock("react-window", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");
  const List = ({
    listRef,
    rowCount,
    rowComponent: RowComponent,
    rowProps,
    className,
    defaultHeight,
  }: {
    listRef?: React.MutableRefObject<{ readonly element: HTMLDivElement | null; scrollToRow: () => void } | null>;
    rowCount: number;
    rowComponent: React.ComponentType<{
      index: number;
      style: React.CSSProperties;
      ariaAttributes: { "aria-posinset": number; "aria-setsize": number; role: "listitem" };
      [key: string]: unknown;
    }>;
    rowProps?: Record<string, unknown>;
    className?: string;
    defaultHeight?: number;
  }) => {
    const elementRef = ReactModule.useRef<HTMLDivElement | null>(null);
    ReactModule.useLayoutEffect(() => {
      if (!listRef) return;
      listRef.current = {
        get element() {
          return elementRef.current;
        },
        scrollToRow: () => {},
      };
      return () => {
        if (listRef.current?.element === elementRef.current) {
          listRef.current = null;
        }
      };
    }, [listRef, rowCount]);

    return (
      <div ref={elementRef} className={className} style={{ height: defaultHeight }}>
        {Array.from({ length: rowCount }, (_, index) => (
          <RowComponent
            key={index}
            index={index}
            style={{}}
            ariaAttributes={{ "aria-posinset": index + 1, "aria-setsize": rowCount, role: "listitem" }}
            {...(rowProps ?? {})}
          />
        ))}
      </div>
    );
  };
  return { List };
});

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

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
  useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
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
    setViewportWidth(980);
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

  it("auto-locks split layout to single when shell width <= 760px", () => {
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

describe("Track B v4 — Master-Detail Two-Pane Split sidebar, narrow lock & drag-and-drop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    setViewportWidth(980);
    resetStores();
  });

  it("renders 214px vertical sidebar with active rail, counts, CRUD footer, and accepts cross-library card drops", () => {
    const onDropContentsToLibrary = vi.fn();
    render(
      <LibraryManagementBar
        variant="sidebar"
        libraries={[
          { id: "1", name: "Clipboard", contentCount: 3, isClipboardHistory: true },
          { id: "2", name: "Launch Deck", contentCount: 5 },
        ]}
        selectedLibraryId="2"
        onSelectLibrary={vi.fn()}
        onCreateLibrary={vi.fn()}
        onRenameLibrary={vi.fn()}
        onClearLibrary={vi.fn()}
        onDeleteLibrary={vi.fn()}
        onDropContentsToLibrary={onDropContentsToLibrary}
      />,
    );

    const sidebar = screen.getByTestId("split-library-sidebar");
    expect(sidebar.id).toBe("desktop-e2e-split-sidebar");
    expect(sidebar.className).toContain("w-[214px]");
    expect(screen.getByTestId("split-sidebar-header")).toBeTruthy();
    expect(screen.getByTestId("sidebar-active-rail")).toBeTruthy();
    expect(screen.getByTestId("sidebar-library-count-2").textContent).toBe("5");
    expect(screen.getByTestId("split-sidebar-actions")).toBeTruthy();

    // Drag a card from library 2 and drop onto library 1 in the left sidebar
    beginContentDrag(undefined, [asContentId(101), asContentId(102)], asLibraryId(2));
    const targetTab = document.querySelector('[data-library-item="1"]') as HTMLElement;
    fireEvent.dragOver(targetTab);
    expect(targetTab.getAttribute("data-drop-target")).toBe("true");
    fireEvent.drop(targetTab);
    expect(onDropContentsToLibrary).toHaveBeenCalledWith([101, 102], "1");
  });

  it("switches AppShell between horizontal bar (single), 214px Master-Detail sidebar (split > 760px), and narrow fallback (<= 760px)", async () => {
    const lib1 = createLibrary({ id: asLibraryId(1), name: "Default", position: 0 });
    const lib2 = createLibrary({ id: asLibraryId(2), name: "Design Tokens", position: 1 });
    const contents: Content[] = [
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, text_value: "Card A" }),
      createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, text_value: "Card B" }),
    ];

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "get_libraries") return [lib1, lib2];
      if (cmd === "get_contents_bulk" || cmd === "get_all_contents") return contents;
      if (cmd === "get_setting") return null;
      return undefined;
    });

    useLibraryStore.setState({ libraries: [lib1, lib2], selectedLibraryId: asLibraryId(1) });
    useContentDataStore.setState({ contents, selectedContentId: asContentId(1), focusContentId: asContentId(1) });
    useSelectionStore.getState().setSelectedContentIds([asContentId(1)], "content-list");

    render(<AppShell />);

    // Default SingleColumn: horizontal bar visible, no split sidebar, single-column content list
    expect(screen.getByTestId("horizontal-library-bar")).toBeTruthy();
    expect(screen.queryByTestId("split-library-sidebar")).toBeNull();
    expect(screen.getByTestId("content-list-container")).toBeTruthy();

    // Click Split toggle at 980px -> Master-Detail TwoPaneSplit activates
    fireEvent.click(screen.getByTestId("layout-mode-split"));
    expect(screen.getByTestId("split-workspace-shell")).toBeTruthy();
    expect(screen.getByTestId("split-library-sidebar")).toBeTruthy();
    expect(screen.getByTestId("split-right-workspace")).toBeTruthy();
    expect(screen.queryByTestId("horizontal-library-bar")).toBeNull();
    // Right pane ALWAYS renders single-column full-width list (no 2-column card grid)
    expect(screen.queryByTestId("content-grid-split")).toBeNull();
    expect(screen.getByTestId("content-list-container")).toBeTruthy();

    // Shrink window to 760px -> auto-locks back to horizontal bar while preserving persisted "split"
    act(() => {
      setViewportWidth(760);
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.queryByTestId("split-library-sidebar")).toBeNull();
    expect(screen.getByTestId("horizontal-library-bar")).toBeTruthy();
    expect(useUiPreferencesStore.getState().layoutMode).toBe("split");

    // Widen back to 980px -> sidebar immediately restores
    act(() => {
      setViewportWidth(980);
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByTestId("split-library-sidebar")).toBeTruthy();
  });

  it("renders high-contrast optical reticle on selected single-column card and supports drag-and-drop reorder", async () => {
    const contents: Content[] = [
      createContent({ id: asContentId(10), library_id: asLibraryId(1), position: 0, text_value: "Alpha" }),
      createContent({ id: asContentId(20), library_id: asLibraryId(1), position: 1, text_value: "Beta" }),
    ];
    useContentDataStore.setState({ contents, selectedContentId: asContentId(10), focusContentId: asContentId(10) });
    useSelectionStore.getState().setSelectedContentIds([asContentId(10)], "content-list");

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={400} />);

    // High-contrast reticle on selected bg-secondary card (never low-contrast border-primary)
    const reticle = screen.getByTestId("card-optical-reticle");
    const cornerBracket = reticle.firstElementChild as HTMLElement;
    expect(cornerBracket.className).toContain("border-foreground/90");
    expect(cornerBracket.className).toContain("dark:border-background/90");
    expect(cornerBracket.className).not.toContain("border-primary");

    const card10 = document.querySelector('[data-content-id="10"]') as HTMLElement;
    const card20 = document.querySelector('[data-content-id="20"]') as HTMLElement;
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
  });
});

describe("Track B v4 — MultiSelectionChordBar, inline alias lock, color swatch & Pinyin search", () => {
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

  it("edits rapid_alias inline, prevents Enter+blur double-submit, validates errors, and persists via update_content_rapid_alias", async () => {
    const item = createContent({ id: asContentId(7), rapid_alias: "old_tag", text_value: "Sample" });
    useContentDataStore.setState({ contents: [item] });

    let resolveSave!: (value: Content) => void;
    mockInvoke.mockImplementation((cmd: string, args: { input: { rapid_alias: string | null } }) => {
      if (cmd === "update_content_rapid_alias") {
        return new Promise<Content>((resolve) => {
          resolveSave = () => resolve({ ...item, rapid_alias: args.input.rapid_alias, updated_at: 999 });
        });
      }
      return Promise.resolve(undefined);
    });

    render(<RapidAliasInlineEditor content={item} isSelected={false} />);

    // Invalid (digits only) rejects without calling backend
    fireEvent.click(screen.getByTestId("inline-alias-pill"));
    const input = screen.getByTestId("inline-alias-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "12345" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(useNotificationStore.getState().notifications.length).toBe(1);

    // Valid alias: Enter + immediate blur must only fire update_content_rapid_alias ONCE
    fireEvent.click(screen.getByTestId("inline-alias-pill"));
    const input2 = screen.getByTestId("inline-alias-input") as HTMLInputElement;
    fireEvent.change(input2, { target: { value: "brand_red" } });
    fireEvent.keyDown(input2, { key: "Enter" });
    fireEvent.blur(input2);

    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_alias", {
      input: { id: 7, rapid_alias: "brand_red" },
    });

    await act(async () => {
      resolveSave(item);
    });
    await waitFor(() => {
      expect(useContentDataStore.getState().contents[0].rapid_alias).toBe("brand_red");
    });
  });

  it("detects HEX/RGB/RGBA (including % alpha) color values and renders a sharp 0px square color swatch preview", () => {
    const hexSwatch = detectColorSwatch("#C23B22");
    expect(hexSwatch?.canonicalHex).toBe("#C23B22");
    expect(hexSwatch?.detailSpec).toBe("rgb(194, 59, 34)");

    expect(detectColorSwatch("#fff")?.canonicalHex).toBe("#FFFFFF");
    expect(detectColorSwatch("rgba(194, 59, 34, 0.5)")?.canonicalHex).toBe("#C23B2280");
    expect(detectColorSwatch("rgba(194, 59, 34, 50%)")?.canonicalHex).toBe("#C23B2280");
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
