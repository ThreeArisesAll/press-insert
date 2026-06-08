/**
 * Unit tests for LibraryList swap mode behavior
 *
 * Covers the cross-library move via library list, added in commit 63e5f51:
 * - isSwapModeActive drives isDisabled on source library
 * - handleSelectWithSwap calls onMoveToLibrary when in swap mode
 * - handleSelectWithSwap falls back to onSelectLibrary in normal mode
 * - onMoveToLibrary optional (backward compatibility)
 */

import { asContentId, asLibraryId } from "../types";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "./testUtils";
import { LibraryList, type Library as LibraryListItem } from "../components/LibraryList";
import { useContentUiStore } from "../store/useContentStore";
import { useNotificationStore } from "../store";

const mockPlaySound = vi.fn();
vi.mock("../utils/sound", () => ({ playSound: (...args: unknown[]) => mockPlaySound(...args) }));

class ResizeObserverMock {
  observe = vi.fn();
  disconnect = vi.fn();
}

describe("LibraryList swap mode", () => {
  const baseLibraries: LibraryListItem[] = [
    { id: "1", name: "Clipboard History", contentCount: 7, isClipboardHistory: true },
    { id: "2", name: "Work Snippets", contentCount: 3 },
    { id: "3", name: "Personal", contentCount: 12 },
    { id: "4", name: "Archive", contentCount: 1 },
  ];

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    // Start with clean swap state and notifications
    act(() => {
      useContentUiStore.getState().clearSharedSwapContentIds();
      useNotificationStore.getState().clear();
    });
    mockPlaySound.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // ============================================================
  // Disabled state based on swap mode
  // ============================================================

  describe("library disabled state", () => {
    it("disables the source library when swap mode is active", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      // Library id="2" should be disabled (source library)
      const disabledItem = screen.getByLabelText("Work Snippets (3 items)");
      expect(disabledItem).toHaveAttribute("aria-disabled", "true");
      expect(disabledItem).toHaveClass("cursor-not-allowed");
    });

    it("does not disable non-source libraries when swap mode is active", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      // Library id="3" should NOT be disabled
      const otherItem = screen.getByLabelText("Personal (12 items)");
      expect(otherItem).not.toHaveAttribute("aria-disabled");
      expect(otherItem).not.toHaveClass("cursor-not-allowed");
    });

    it("does not disable any library when swap mode is not active", () => {
      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      // No library should be disabled
      const allTabs = screen.getAllByRole("tab");
      for (const tab of allTabs) {
        expect(tab).not.toHaveAttribute("aria-disabled");
        expect(tab).not.toHaveClass("cursor-not-allowed");
      }
    });

    it("disables clipboard history as source library", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(5), asContentId(6)], asLibraryId(1));
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      // Clipboard history (id="1") should be disabled
      const clipboardItem = screen.getByLabelText("Clipboard History (7 items)");
      expect(clipboardItem).toHaveAttribute("aria-disabled", "true");
    });

    it("enables clipboard history when it is NOT the source library", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      // Clipboard history (id="1") should NOT be disabled since source is id="2"
      const clipboardItem = screen.getByLabelText("Clipboard History (7 items)");
      expect(clipboardItem).not.toHaveAttribute("aria-disabled");
    });
  });

  // ============================================================
  // handleSelectWithSwap routing
  // ============================================================

  describe("handleSelectWithSwap routing", () => {
    it("calls onMoveToLibrary when swap mode is active and clicking a non-source library", () => {
      const onMoveToLibrary = vi.fn();
      const onSelectLibrary = vi.fn();

      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(
        <LibraryList
          libraries={baseLibraries}
          selectedLibraryId="1"
          onSelectLibrary={onSelectLibrary}
          onMoveToLibrary={onMoveToLibrary}
        />,
      );

      // Click Personal library (id="3", not disabled, not the source)
      fireEvent.click(screen.getByLabelText("Personal (12 items)"));

      expect(onMoveToLibrary).toHaveBeenCalledTimes(1);
      expect(onMoveToLibrary).toHaveBeenCalledWith("3");
      expect(onSelectLibrary).not.toHaveBeenCalled();
    });

    it("calls onMoveToLibrary when clicking clipboard history in swap mode where it's not the source", () => {
      const onMoveToLibrary = vi.fn();
      const onSelectLibrary = vi.fn();

      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(
        <LibraryList
          libraries={baseLibraries}
          selectedLibraryId="1"
          onSelectLibrary={onSelectLibrary}
          onMoveToLibrary={onMoveToLibrary}
        />,
      );

      // Click clipboard history (id="1", not the source which is id="2")
      fireEvent.click(screen.getByLabelText("Clipboard History (7 items)"));

      expect(onMoveToLibrary).toHaveBeenCalledTimes(1);
      expect(onMoveToLibrary).toHaveBeenCalledWith("1");
      expect(onSelectLibrary).not.toHaveBeenCalled();
    });

    it("shows error and plays cancel sound when clicking the disabled source library in swap mode", () => {
      const onMoveToLibrary = vi.fn();
      const onSelectLibrary = vi.fn();

      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(
        <LibraryList
          libraries={baseLibraries}
          selectedLibraryId="1"
          onSelectLibrary={onSelectLibrary}
          onMoveToLibrary={onMoveToLibrary}
        />,
      );

      // Click the disabled source library Work Snippets (id="2")
      fireEvent.click(screen.getByLabelText("Work Snippets (3 items)"));

      expect(onMoveToLibrary).not.toHaveBeenCalled();
      expect(onSelectLibrary).not.toHaveBeenCalled();
      expect(mockPlaySound).toHaveBeenCalledWith("/sounds/cancel-1.mp3");
      expect(useNotificationStore.getState().notifications.length).toBeGreaterThan(0);
      expect(useNotificationStore.getState().notifications[0].type).toBe("error");
    });

    it("calls onSelectLibrary in normal mode (no swap active)", () => {
      const onMoveToLibrary = vi.fn();
      const onSelectLibrary = vi.fn();

      render(
        <LibraryList
          libraries={baseLibraries}
          selectedLibraryId="1"
          onSelectLibrary={onSelectLibrary}
          onMoveToLibrary={onMoveToLibrary}
        />,
      );

      // Click Personal library (id="3")
      fireEvent.click(screen.getByLabelText("Personal (12 items)"));

      expect(onSelectLibrary).toHaveBeenCalledTimes(1);
      expect(onSelectLibrary).toHaveBeenCalledWith("3");
      expect(onMoveToLibrary).not.toHaveBeenCalled();
    });

    it("calls onSelectLibrary for clipboard history in normal mode", () => {
      const onSelectLibrary = vi.fn();

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={onSelectLibrary} />);

      fireEvent.click(screen.getByLabelText("Clipboard History (7 items)"));

      expect(onSelectLibrary).toHaveBeenCalledTimes(1);
      expect(onSelectLibrary).toHaveBeenCalledWith("1");
    });
  });

  // ============================================================
  // onMoveToLibrary optional (backward compatibility)
  // ============================================================

  describe("onMoveToLibrary optional backward compatibility", () => {
    it("falls back to onSelectLibrary when swap mode is active but onMoveToLibrary is not provided", () => {
      const onSelectLibrary = vi.fn();

      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(
        <LibraryList
          libraries={baseLibraries}
          selectedLibraryId="1"
          onSelectLibrary={onSelectLibrary}
          // onMoveToLibrary intentionally omitted
        />,
      );

      // Click a non-source library
      const otherLibrary = screen.getByLabelText("Personal (12 items)");
      fireEvent.click(otherLibrary);

      // Should fall back to onSelectLibrary
      expect(onSelectLibrary).toHaveBeenCalledTimes(1);
      expect(onSelectLibrary).toHaveBeenCalledWith("3");
    });

    it("renders without crashing when swap mode is active and onMoveToLibrary is not provided", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      const { container } = render(
        <LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />,
      );

      // Component should render without errors
      expect(screen.getByLabelText("Personal (12 items)")).toBeInTheDocument();
      expect(screen.getByLabelText("Work Snippets (3 items)")).toBeInTheDocument();
    });

    it("calls onSelectLibrary when swap mode transitions from active to inactive", () => {
      const onSelectLibrary = vi.fn();

      const { rerender } = render(
        <LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={onSelectLibrary} />,
      );

      // Activate swap mode
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      // Deactivate swap mode
      act(() => {
        useContentUiStore.getState().clearSharedSwapContentIds();
      });

      // After deactivation, a click should call onSelectLibrary
      rerender(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={onSelectLibrary} />);

      fireEvent.click(screen.getByLabelText("Personal (12 items)"));

      expect(onSelectLibrary).toHaveBeenCalledTimes(1);
      expect(onSelectLibrary).toHaveBeenCalledWith("3");
    });
  });

  // ============================================================
  // Visual state in swap mode
  // ============================================================

  describe("visual state in swap mode", () => {
    it("disabled library shows cursor-not-allowed class", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      const disabledItem = screen.getByLabelText("Work Snippets (3 items)");
      expect(disabledItem).toHaveClass("cursor-not-allowed");
    });

    it("non-disabled library shows cursor-pointer class in swap mode", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      const enabledItem = screen.getByLabelText("Personal (12 items)");
      expect(enabledItem).toHaveClass("cursor-pointer");
      expect(enabledItem).not.toHaveClass("cursor-not-allowed");
    });

    it("disabled library shows opacity-40 class", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(2));
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      const disabledItem = screen.getByLabelText("Work Snippets (3 items)");
      expect(disabledItem).toHaveClass("opacity-40");
    });
  });

  // ============================================================
  // Edge cases
  // ============================================================

  describe("edge cases", () => {
    it("handles sharedSwapSourceLibraryId being null in swap mode", () => {
      // When content spans multiple libraries, sourceLibraryId can be null
      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        useContentUiStore.getState().setSharedSwapContentIds([1, 2], null);
      });

      render(<LibraryList libraries={baseLibraries} selectedLibraryId="1" onSelectLibrary={vi.fn()} />);

      // No library should have aria-disabled since sourceLibraryId is null
      const allTabs = screen.getAllByRole("tab");
      for (const tab of allTabs) {
        expect(tab).not.toHaveAttribute("aria-disabled");
      }
    });

    it("handles single library in swap mode without crash", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1)], asLibraryId(2));
      });

      const singleLibrary: LibraryListItem[] = [{ id: "1", name: "Only Library", contentCount: 5 }];

      const { container } = render(
        <LibraryList libraries={singleLibrary} selectedLibraryId="1" onSelectLibrary={vi.fn()} />,
      );

      expect(screen.getByLabelText("Only Library (5 items)")).toBeInTheDocument();
    });

    it("correctly computes isDisabled for each library independently", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(10), asContentId(20)], asLibraryId(4));
      });

      const manyLibraries: LibraryListItem[] = [
        { id: "a", name: "Alpha", contentCount: 1 },
        { id: "b", name: "Beta", contentCount: 2 },
        { id: "4", name: "SourceLib", contentCount: 5 },
        { id: "c", name: "Gamma", contentCount: 3 },
      ];

      render(<LibraryList libraries={manyLibraries} selectedLibraryId="a" onSelectLibrary={vi.fn()} />);

      // Only library with id="4" should be disabled
      const sourceLibrary = screen.getByLabelText("SourceLib (5 items)");
      expect(sourceLibrary).toHaveAttribute("aria-disabled", "true");

      // Other libraries should not be disabled
      const alphaLib = screen.getByLabelText("Alpha (1 items)");
      const betaLib = screen.getByLabelText("Beta (2 items)");
      const gammaLib = screen.getByLabelText("Gamma (3 items)");
      expect(alphaLib).not.toHaveAttribute("aria-disabled");
      expect(betaLib).not.toHaveAttribute("aria-disabled");
      expect(gammaLib).not.toHaveAttribute("aria-disabled");
    });
  });
});
