import React from "react";
import { act, fireEvent, render, screen, within } from "./testUtils";
import { describe, expect, it, vi, beforeEach, type Mock } from "vitest";
import { SearchPanel } from "../components/SearchPanel";
import type { SearchContentType, SearchScope } from "../utils/contentSearch";

// ---------------------------------------------------------------------------
// Mock stores — SearchPanel reads these to feed useContentSearch options
// ---------------------------------------------------------------------------
vi.mock("../store/useContentDataStore", () => ({
  useContentDataStore: vi.fn((selector: (state: Record<string, unknown>) => unknown) => selector({ contents: [] })),
}));

vi.mock("../store/useLibraryStore", () => ({
  useLibraryStore: vi.fn((selector: (state: Record<string, unknown>) => unknown) =>
    selector({ selectedLibraryId: null, libraries: [] }),
  ),
}));

vi.mock("../store/libraryViewData", () => ({ useAppLibraryViewData: vi.fn(() => ({ currentContents: [] })) }));

// ---------------------------------------------------------------------------
// Mock useContentSearch — returns configurable state for each test
// ---------------------------------------------------------------------------
const setSearchQuery = vi.fn();
const setSearchScope = vi.fn();
const setSearchContentTypes = vi.fn();
const setSearchMatchRapidId = vi.fn();
const handleToggleSearchTag = vi.fn();
const handleClearSearchTags = vi.fn();

let hookOverrides: Record<string, unknown> = {};

function hookDefaults() {
  return {
    availableSearchTags: ["work", "urgent"],
    handleClearSearchTags,
    handleToggleSearchTag,
    isSearchActive: false,
    searchContentTypes: [] as SearchContentType[],
    searchMatchRapidId: true,
    searchQuery: "",
    searchResults: [] as unknown[],
    searchResultsSortMode: "recent" as const,
    searchScope: "current" as SearchScope,
    selectedSearchTags: [] as string[],
    setSearchContentTypes,
    setSearchMatchRapidId,
    setSearchQuery,
    setSearchScope,
    ...hookOverrides,
  };
}

vi.mock("../hooks/useContentSearch", () => ({ useContentSearch: vi.fn(() => hookDefaults()) }));

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
function renderSearchPanel(overrides: Record<string, unknown> = {}) {
  hookOverrides = overrides;
  const result = render(<SearchPanel />);
  return { ...result };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("SearchPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hookOverrides = {};
  });

  it("treats current scope as the default baseline filter state", () => {
    renderSearchPanel();
    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));

    const currentButton = screen.getByRole("button", { name: "Current" });
    expect(currentButton).toHaveClass("bg-secondary");
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("opens filter popover and toggles a tag", () => {
    renderSearchPanel();

    expect(screen.queryByRole("button", { name: "#work" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));

    const tagButton = screen.getByRole("button", { name: "#work" });
    fireEvent.click(tagButton);

    expect(handleToggleSearchTag).toHaveBeenCalledWith("work");
  });

  it("changes scope from filters popover", () => {
    renderSearchPanel({ searchScope: "global" });

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Current" }));

    expect(setSearchScope).toHaveBeenCalledWith("current");
  });

  it("closes filter popover when clicking outside", () => {
    renderSearchPanel();

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    expect(screen.getByRole("button", { name: "#work" })).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("button", { name: "#work" })).toBeNull();
  });

  it("closes filter popover when clicking blank space inside the search panel", () => {
    const { container } = renderSearchPanel();

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    expect(screen.getByRole("button", { name: "#work" })).toBeInTheDocument();

    const panelRoot = container.firstElementChild;
    expect(panelRoot).not.toBeNull();

    fireEvent.mouseDown(panelRoot!);
    expect(screen.queryByRole("button", { name: "#work" })).toBeNull();
  });

  it("closes filter popover when touching outside", () => {
    renderSearchPanel();

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    expect(screen.getByRole("button", { name: "#work" })).toBeInTheDocument();

    fireEvent.touchStart(document.body);
    expect(screen.queryByRole("button", { name: "#work" })).toBeNull();
  });

  it("closes filter popover when pressing Escape", () => {
    renderSearchPanel();

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    expect(screen.getByRole("button", { name: "#work" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "#work" })).toBeNull();
  });

  it("shows reset button when filters are active and resets all filters", () => {
    renderSearchPanel({
      searchScope: "global",
      searchContentTypes: ["image"],
      selectedSearchTags: ["urgent"],
      isSearchActive: true,
    });

    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    expect(setSearchScope).toHaveBeenCalledWith("current");
    expect(setSearchContentTypes).toHaveBeenCalledWith([]);
    expect(handleClearSearchTags).toHaveBeenCalled();
  });

  it("renders reset button to the left of the filters button", () => {
    renderSearchPanel({
      searchScope: "global",
      searchContentTypes: ["image"],
      selectedSearchTags: ["urgent"],
      isSearchActive: true,
    });

    const resetButton = screen.getByRole("button", { name: "Reset" });
    const filterButton = screen.getByRole("button", { name: "Toggle filters" });
    expect(resetButton.compareDocumentPosition(filterButton)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("uses a standalone rounded shape for filters when reset is hidden", () => {
    renderSearchPanel();

    const filterButton = screen.getByRole("button", { name: "Toggle filters" });
    expect(filterButton).toHaveClass("rounded-xl");
    expect(filterButton).not.toHaveClass("rounded-r-xl");
    expect(filterButton).toHaveClass("min-w-[80px]");
  });

  it("uses split button corners and min widths when reset is visible", () => {
    renderSearchPanel({
      searchScope: "global",
      searchContentTypes: ["image"],
      selectedSearchTags: ["urgent"],
      isSearchActive: true,
    });

    const resetButton = screen.getByRole("button", { name: "Reset" });
    const filterButton = screen.getByRole("button", { name: "Toggle filters" });

    expect(resetButton).toHaveClass("min-w-[80px]");
    expect(filterButton).toHaveClass("rounded-r-xl");
    expect(filterButton).not.toHaveClass("rounded-xl");
    expect(filterButton).toHaveClass("min-w-[80px]");
  });

  it("toggles Rapid ID matching in filters", () => {
    renderSearchPanel({ searchMatchRapidId: true });

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    fireEvent.click(screen.getByRole("switch", { name: "Match Rapid ID" }));

    expect(setSearchMatchRapidId).toHaveBeenCalledWith(false);
  });

  it("resets Rapid ID matching when it is disabled", () => {
    renderSearchPanel({ searchQuery: "", searchMatchRapidId: false, isSearchActive: false });

    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    expect(setSearchMatchRapidId).toHaveBeenCalledWith(true);
  });

  it("shows reset button when only scope is global and search is inactive", () => {
    renderSearchPanel({ searchScope: "global", isSearchActive: false, searchContentTypes: [], selectedSearchTags: [] });

    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(setSearchScope).toHaveBeenCalledWith("current");
  });

  it("highlights filters button when scope is global", () => {
    renderSearchPanel({ searchScope: "global", isSearchActive: false });

    const filterButton = screen.getByRole("button", { name: "Toggle filters" });
    expect(filterButton).toHaveClass("bg-secondary");
  });

  it("highlights filters button when Rapid ID matching is disabled without query", () => {
    renderSearchPanel({ searchQuery: "", searchMatchRapidId: false, isSearchActive: false });

    const filterButton = screen.getByRole("button", { name: "Toggle filters" });
    expect(filterButton).toHaveClass("bg-secondary");
  });

  it("shows reset button when content type filter is active even without query", () => {
    renderSearchPanel({
      searchScope: "current",
      isSearchActive: true,
      searchContentTypes: ["image"],
      selectedSearchTags: [],
    });

    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();
  });

  it("does not render inline filter chips when filters are active", () => {
    renderSearchPanel({
      searchScope: "current",
      searchContentTypes: ["image"],
      selectedSearchTags: ["urgent"],
      isSearchActive: true,
    });

    // Filter panel is rendered but hidden via CSS (not in DOM via conditional rendering)
    // The panel exists in DOM but is visually hidden using visibility:hidden
    // We check it's not visible to the user
    const filterButton = screen.getByRole("button", { name: "Toggle filters" });
    expect(filterButton).toHaveAttribute("aria-expanded", "false");
  });

  it("does not show active filter count on the filters button", () => {
    renderSearchPanel({
      searchQuery: "42",
      searchScope: "current",
      searchContentTypes: ["image"],
      selectedSearchTags: ["urgent"],
      searchMatchRapidId: false,
      isSearchActive: true,
    });

    const filterButton = screen.getByRole("button", { name: "Toggle filters" });
    expect(filterButton).toHaveTextContent("Filters");
    expect(filterButton).not.toHaveTextContent(/\d/);
  });

  it("does not render a scope toggle button in the search bar", () => {
    renderSearchPanel({ searchScope: "global" });
    expect(screen.queryByRole("button", { name: /Search scope:/i })).toBeNull();
  });

  it("shows empty tags message when no tags are available", () => {
    const { container } = renderSearchPanel({ availableSearchTags: [] });
    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));

    expect(screen.getByText("No tags available.")).toBeInTheDocument();
    const filterPanel = container.querySelector<HTMLElement>('[class*="absolute"][class*="z-20"]');
    expect(filterPanel).toBeTruthy();
    expect(within(filterPanel!).queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("shows disabled clear button when query is empty", () => {
    renderSearchPanel({ searchQuery: "" });
    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
  });

  it("clears search query from the inline clear button", () => {
    renderSearchPanel({ searchQuery: "invoice" });

    const clearButton = screen.getByRole("button", { name: "Clear" });
    expect(clearButton).toBeEnabled();

    fireEvent.click(clearButton);
    expect(setSearchQuery).toHaveBeenCalledWith("");
  });

  it("clears whitespace-only query from clear button", () => {
    renderSearchPanel({ searchQuery: "   " });

    const clearButton = screen.getByRole("button", { name: "Clear" });
    expect(clearButton).toBeEnabled();

    fireEvent.click(clearButton);
    expect(setSearchQuery).toHaveBeenCalledWith("");
  });

  it("shows tooltip for filter button", async () => {
    vi.useFakeTimers();
    try {
      renderSearchPanel({ searchScope: "global" });

      const filterButton = screen.getByRole("button", { name: "Toggle filters" });
      const filterTrigger = filterButton.closest("span[aria-describedby]") ?? filterButton;
      fireEvent.mouseEnter(filterTrigger);

      await act(async () => {
        vi.advanceTimersByTime(360);
        await Promise.resolve();
      });

      expect(screen.getByRole("tooltip")).toHaveTextContent("Filters");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses panel border and background colors aligned with AI action panel", () => {
    renderSearchPanel();
    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));

    const panelHeading = screen.getByText("Scope");
    // Filter panel is now rendered with CSS visibility control, use closest() to find the outer panel
    const panel = panelHeading.closest('div[class*="rounded-xl"]');

    expect(panel).not.toBeNull();
    expect(panel).toHaveClass("border-border/20");
    expect(panel).toHaveClass("bg-surface-variant");
  });

  it("supports selecting multiple content types", async () => {
    renderSearchPanel({ searchContentTypes: ["file"] });

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    const urlButton = await screen.findByRole("button", { name: "URL" }, { timeout: 3000 });
    fireEvent.click(urlButton);

    expect(setSearchContentTypes).toHaveBeenCalledWith(["file", "url"]);
  });

  it("clears type filter when toggling off the last selected content type", async () => {
    renderSearchPanel({ searchContentTypes: ["file"] });

    fireEvent.click(screen.getByRole("button", { name: "Toggle filters" }));
    const fileButton = await screen.findByRole("button", { name: "File" }, { timeout: 3000 });
    fireEvent.click(fileButton);

    expect(setSearchContentTypes).toHaveBeenCalledWith([]);
  });

  describe("search:focus event handling", () => {
    it("focuses and selects text in search input when search:focus event fires", () => {
      const originalSelect = HTMLInputElement.prototype.select;
      const selectSpy = vi.fn();
      HTMLInputElement.prototype.select = selectSpy;

      try {
        const { container } = renderSearchPanel({ searchQuery: "existing query" });

        const searchInput = container.querySelector('input[type="text"]') as HTMLInputElement;
        expect(searchInput).not.toBeNull();

        vi.mocked(selectSpy).mockClear();
        act(() => {
          window.dispatchEvent(new CustomEvent("search:focus"));
        });

        expect(selectSpy).toHaveBeenCalled();
      } finally {
        HTMLInputElement.prototype.select = originalSelect;
      }
    });

    it("handles search:focus event when input is not focused", () => {
      const originalFocus = HTMLInputElement.prototype.focus;
      const focusSpy = vi.fn();
      HTMLInputElement.prototype.focus = focusSpy;

      try {
        renderSearchPanel();

        act(() => {
          window.dispatchEvent(new CustomEvent("search:focus"));
        });

        expect(focusSpy).toHaveBeenCalled();
      } finally {
        HTMLInputElement.prototype.focus = originalFocus;
      }
    });

    it("prevents default behavior when handling search:focus event", () => {
      const originalPreventDefault = Event.prototype.preventDefault;
      const preventDefaultSpy = vi.fn();
      Event.prototype.preventDefault = preventDefaultSpy;

      try {
        renderSearchPanel();

        act(() => {
          window.dispatchEvent(new CustomEvent("search:focus"));
        });

        expect(preventDefaultSpy).toHaveBeenCalled();
      } finally {
        Event.prototype.preventDefault = originalPreventDefault;
      }
    });

    it("cleans up search:focus event listener on unmount", () => {
      const addEventListenerSpy = vi.spyOn(window, "addEventListener");
      const removeEventListenerSpy = vi.spyOn(window, "removeEventListener");

      const { unmount } = renderSearchPanel();

      const listenersAdded = addEventListenerSpy.mock.calls.filter((call) => call[0] === "search:focus");
      expect(listenersAdded.length).toBeGreaterThan(0);

      unmount();

      const listenersRemoved = removeEventListenerSpy.mock.calls.filter((call) => call[0] === "search:focus");
      expect(listenersRemoved.length).toBe(listenersAdded.length);
    });
  });
});
