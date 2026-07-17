/**
 * Tests for ContentList handleSwapExecute behavior
 *
 * Covers the swap execution logic added in recent commits:
 * - Single-item swap: optimistic update, API persistence, error rollback
 * - Multi-item group move: position rebuild algorithm, API persistence, error rollback
 * - handleSwapActivate: multi-selection toggle logic, shared store sync
 * - Escape key clears swap mode
 * - registerExternalDialog effect for swap mode
 *
 * Uses real stores so that handleSwapExecute can read/write useContentDataStore.getState().
 */

import { asContentId, asLibraryId } from "../types";
import React from "react";
import { act, render } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContentList } from "../components/ContentList/ContentList";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { useModalStore } from "../store/useModalStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";
import type { VirtualizedRowProps } from "../components/ContentList/types";

// --- Captured row props for triggering swap callbacks ---
let capturedRowProps: VirtualizedRowProps | null = null;
const mockUpdateContentsPositions = vi.fn();
const mockPlaySound = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../api", () => ({
  createContent: vi.fn(),
  getContents: vi.fn(),
  updateContentsPositions: (...args: unknown[]) => mockUpdateContentsPositions(...args),
}));

vi.mock("../utils/sound", () => ({ playSound: (...args: unknown[]) => mockPlaySound(...args) }));

vi.mock("../components/ScrollEdgeIndicators", () => ({ ScrollEdgeIndicators: () => null }));

vi.mock("../components/ContentList/VirtualizedContentRow", () => ({
  VirtualizedContentRow: (props: VirtualizedRowProps & { index: number }) => {
    capturedRowProps = props;
    const content = props.sortedContents[props.index];
    return <div data-content-id={content.id}>{content.text_value ?? String(content.id)}</div>;
  },
}));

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
    rowComponent: React.ComponentType<{ index: number; style: React.CSSProperties; [key: string]: unknown }>;
    rowProps?: Record<string, unknown>;
    className?: string;
    defaultHeight?: number;
  }) => {
    const elementRef = ReactModule.useRef<HTMLDivElement | null>(null);

    ReactModule.useLayoutEffect(() => {
      const element = elementRef.current;
      if (!element || !listRef) return;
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
    }, [defaultHeight, listRef, rowCount]);

    return (
      <div ref={elementRef} className={className} style={{ height: defaultHeight }}>
        {Array.from({ length: rowCount }, (_, index) => (
          <RowComponent key={index} index={index} style={{}} {...(rowProps ?? {})} />
        ))}
      </div>
    );
  };

  return { List };
});

// --- helpers ---

function seedStores(contents: Content[], selectedContentId: number | null = null) {
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useContentDataStore.setState({ contents, selectedContentId });
  useInputModeStore.setState({ inputMode: "normal" });
  useSelectionStore.getState().clearSelection();
  useContentUiStore.getState().clearSharedSwapContentIds();
  useContentUiStore.getState().clearTransferState();
  useModalStore.getState().closeAllModals();
  useUiPreferencesStore.setState({ contentSortMode: "manual" });
}

// --- test suite ---

describe("ContentList swap execute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps = null;
    mockUpdateContentsPositions.mockResolvedValue(undefined);
    seedStores([]);
  });

  describe("single-item swap", () => {
    it("swaps positions and persists via API on success", async () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
        createContent({ id: asContentId(3), position: 2 }),
      ];
      seedStores(contents, 1);

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);
      expect(capturedRowProps).not.toBeNull();

      // Activate swap on item 1
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      // Execute swap targeting item 3
      await act(async () => {
        await capturedRowProps!.onSwapExecute(asContentId(3));
      });

      // Positions should be swapped in the store
      const updatedContents = useContentDataStore.getState().contents;
      const item1 = updatedContents.find((c) => c.id === asContentId(1));
      const item3 = updatedContents.find((c) => c.id === asContentId(3));
      expect(item1?.position).toBe(2);
      expect(item3?.position).toBe(0);

      // API should have been called
      expect(mockUpdateContentsPositions).toHaveBeenCalledWith(1, [
        { id: asContentId(1), position: 2 },
        { id: asContentId(3), position: 0 },
      ]);

      // Success sound should have been played
      expect(mockPlaySound).toHaveBeenCalledWith("/sounds/success-3.mp3");

      // Shared swap state should be cleared
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    });

    it("rolls back store contents when API call fails", async () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
      ];
      seedStores(contents, 1);
      mockUpdateContentsPositions.mockRejectedValue(new Error("API failure"));

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      await act(async () => {
        await capturedRowProps!.onSwapExecute(asContentId(2));
      });

      // Store should be rolled back to original positions
      const finalContents = useContentDataStore.getState().contents;
      const item1 = finalContents.find((c) => c.id === asContentId(1));
      const item2 = finalContents.find((c) => c.id === asContentId(2));
      expect(item1?.position).toBe(0);
      expect(item2?.position).toBe(1);

      // Sound should NOT have been played (API failed)
      expect(mockPlaySound).not.toHaveBeenCalled();
    });

    it("does nothing when target content is in source group", async () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
      ];
      seedStores(contents, 1);

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      // Try to swap with the source item itself
      await act(async () => {
        await capturedRowProps!.onSwapExecute(asContentId(1));
      });

      // Nothing should change
      const finalContents = useContentDataStore.getState().contents;
      expect(finalContents.find((c) => c.id === asContentId(1))?.position).toBe(0);
      expect(mockUpdateContentsPositions).not.toHaveBeenCalled();
    });
  });

  describe("multi-item group move", () => {
    it("places all source items after the target in correct order", async () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
        createContent({ id: asContentId(3), position: 2 }),
        createContent({ id: asContentId(4), position: 3 }),
        createContent({ id: asContentId(5), position: 4 }),
      ];
      seedStores(contents, 1);

      // Select items 1 and 2 as multi-selection
      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      // Activate swap with item 1 (which is part of multi-selection)
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      // Verify swap source IDs contain the multi-selection
      expect(capturedRowProps!.swapSourceContentIds).toEqual([1, 2]);

      // Execute group move targeting item 4
      await act(async () => {
        await capturedRowProps!.onSwapExecute(asContentId(4));
      });

      // After group move: 3 should be first, then 4, then 1 and 2, then 5
      const finalContents = useContentDataStore.getState().contents;
      const sorted = [...finalContents].sort((a, b) => a.position - b.position);
      expect(sorted.map((c) => c.id)).toEqual([3, 4, 1, 2, 5]);

      expect(mockUpdateContentsPositions).toHaveBeenCalled();
      expect(mockPlaySound).toHaveBeenCalledWith("/sounds/success-3.mp3");
    });

    it("rolls back on API failure", async () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
        createContent({ id: asContentId(3), position: 2 }),
      ];
      seedStores(contents, 1);
      mockUpdateContentsPositions.mockRejectedValue(new Error("Persist failed"));

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      await act(async () => {
        await capturedRowProps!.onSwapExecute(asContentId(3));
      });

      // Positions should be rolled back
      const finalContents = useContentDataStore.getState().contents;
      const item1 = finalContents.find((c) => c.id === asContentId(1));
      const item2 = finalContents.find((c) => c.id === asContentId(2));
      const item3 = finalContents.find((c) => c.id === asContentId(3));
      expect(item1?.position).toBe(0);
      expect(item2?.position).toBe(1);
      expect(item3?.position).toBe(2);
    });

    it("preserves contents from other libraries", async () => {
      const contents = [
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        createContent({ id: asContentId(1), library_id: asContentId(1), position: 0 }),
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        createContent({ id: asContentId(2), library_id: asContentId(1), position: 1 }),
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        createContent({ id: asContentId(3), library_id: asContentId(1), position: 2 }),
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        createContent({ id: asContentId(10), library_id: asContentId(2), position: 0 }),
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        createContent({ id: asContentId(11), library_id: asContentId(2), position: 1 }),
      ];
      seedStores(contents, 1);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");

      render(
        <ContentList contents={contents.filter((c) => c.library_id === 1)} libraryId={asLibraryId(1)} height={200} />,
      );

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      await act(async () => {
        await capturedRowProps!.onSwapExecute(asContentId(3));
      });

      // Library 2 contents should be untouched
      const finalContents = useContentDataStore.getState().contents;
      const lib2Contents = finalContents.filter((c) => c.library_id === 2);
      expect(lib2Contents.find((c) => c.id === asContentId(10))?.position).toBe(0);
      expect(lib2Contents.find((c) => c.id === asContentId(11))?.position).toBe(1);
    });
  });

  describe("handleSwapActivate", () => {
    it("sets single item as swap source", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
      ];
      seedStores(contents, 1);

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      expect(capturedRowProps!.swapSourceContentIds).toEqual([1]);
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1]);
      expect(useContentUiStore.getState().sharedSwapSourceLibraryId).toBe(1);
    });

    it("toggles off when activating the same single item again", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
      ];
      seedStores(contents, 1);

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      // First activation: set swap source
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });
      expect(capturedRowProps!.swapSourceContentIds).toEqual([1]);

      // Second activation on same item: toggle off
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });
      expect(capturedRowProps!.swapSourceContentIds).toEqual([]);
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    });

    it("uses entire multi-selection as swap source when clicked card is in selection", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
        createContent({ id: asContentId(3), position: 2 }),
      ];
      seedStores(contents, 1);

      // Select items 1 and 2
      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      // Click on item 1 which is part of the multi-selection
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      // Should use the entire selection as swap source
      expect(capturedRowProps!.swapSourceContentIds).toEqual([1, 2]);
    });

    it("toggles off multi-selection swap when clicking again with same selection", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
        createContent({ id: asContentId(3), position: 2 }),
      ];
      seedStores(contents, 1);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      // First activation
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });
      expect(capturedRowProps!.swapSourceContentIds).toEqual([1, 2]);

      // Second activation: should toggle off since selection matches
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });
      expect(capturedRowProps!.swapSourceContentIds).toEqual([]);
    });

    it("falls back to single item when clicked card is NOT in multi-selection", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
        createContent({ id: asContentId(3), position: 2 }),
      ];
      seedStores(contents, 1);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      // Click on item 3 which is NOT in the multi-selection
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(3));
      });

      // Should use only item 3 as swap source (single item)
      expect(capturedRowProps!.swapSourceContentIds).toEqual([3]);
    });
  });

  describe("Escape key clears swap mode", () => {
    it("clears swap state and shared store when Escape is pressed during swap mode", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
      ];
      seedStores(contents, 1);

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      // Activate swap mode
      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });
      expect(capturedRowProps!.swapSourceContentIds).toEqual([1]);

      // Press Escape
      const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        window.dispatchEvent(escEvent);
      });

      // Shared store should be cleared
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    });

    it("does not process Escape when swap mode is not active", () => {
      const contents = [createContent({ id: asContentId(1), position: 0 })];
      seedStores(contents, 1);

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        window.dispatchEvent(escEvent);
      });

      // stopGlobalKeydownDispatch should NOT be called when swap mode is inactive
      // (shared state should remain empty)
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    });
  });

  describe("cross-star-group blocking for multi-item swap", () => {
    it("computes isSwapSourceStarred=true when all multi-item sources are starred", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, is_starred: true }),
        createContent({ id: asContentId(2), position: 1, is_starred: true }),
        createContent({ id: asContentId(3), position: 2, is_starred: false }),
      ];
      seedStores(contents, 1);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      expect(capturedRowProps!.swapSourceContentIds).toEqual([1, 2]);
      expect(capturedRowProps!.isSwapSourceStarred).toBe(true);
    });

    it("computes isSwapSourceStarred=false when all multi-item sources are non-starred", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, is_starred: false }),
        createContent({ id: asContentId(2), position: 1, is_starred: false }),
        createContent({ id: asContentId(3), position: 2, is_starred: true }),
      ];
      seedStores(contents, 1);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      expect(capturedRowProps!.swapSourceContentIds).toEqual([1, 2]);
      expect(capturedRowProps!.isSwapSourceStarred).toBe(false);
    });

    it("computes isSwapSourceStarred=null when multi-item sources have mixed star status", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, is_starred: true }),
        createContent({ id: asContentId(2), position: 1, is_starred: false }),
        createContent({ id: asContentId(3), position: 2, is_starred: false }),
      ];
      seedStores(contents, 1);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });

      expect(capturedRowProps!.swapSourceContentIds).toEqual([1, 2]);
      expect(capturedRowProps!.isSwapSourceStarred).toBeNull();
    });
  });

  describe("sort mode change clears swap state", () => {
    it("clears shared swap state when sort mode changes from manual to non-manual", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
      ];
      seedStores(contents, 1);

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1]);

      // Change sort mode to non-manual
      act(() => {
        useUiPreferencesStore.setState({ contentSortMode: "content-type" });
      });

      // Both local and shared swap state should be cleared
      expect(capturedRowProps!.swapSourceContentIds).toEqual([]);
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    });
  });

  describe("non-manual sort mode blocks within-library swap", () => {
    it("blocks same-library swap and plays cancel feedback when sort mode is non-manual", async () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0 }),
        createContent({ id: asContentId(2), position: 1 }),
        createContent({ id: asContentId(3), position: 2 }),
      ];
      seedStores(contents, 1);
      // Non-manual sort: within-library position swap is disabled; only
      // cross-library move is allowed.
      useUiPreferencesStore.setState({ contentSortMode: "content-type" });

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);
      expect(capturedRowProps).not.toBeNull();

      act(() => {
        capturedRowProps!.onSwapActivate(asContentId(1));
      });
      expect(capturedRowProps!.swapSourceContentIds).toEqual([1]);

      await act(async () => {
        await capturedRowProps!.onSwapExecute(asContentId(3));
      });

      // Positions unchanged — within-library swap blocked in non-manual mode.
      const finalContents = useContentDataStore.getState().contents;
      expect(finalContents.find((c) => c.id === asContentId(1))?.position).toBe(0);
      expect(finalContents.find((c) => c.id === asContentId(3))?.position).toBe(2);
      expect(mockUpdateContentsPositions).not.toHaveBeenCalled();
      // Cancel feedback played.
      expect(mockPlaySound).toHaveBeenCalledWith("/sounds/cancel-1.mp3");

      // Restore default
      useUiPreferencesStore.setState({ contentSortMode: "manual" });
    });
  });
});
