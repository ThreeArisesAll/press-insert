/**
 * Tests for the Cmd/Ctrl + S keyboard shortcut that activates Swap position mode.
 *
 * Covers the wiring added for the shortcut:
 * - ContentList listens for the `content-list:activate-swap` custom event and
 *   activates swap mode for the current selection when the event scope matches
 * - SearchResultsList does the same with the `search-results` scope
 * - Lists ignore events with a non-matching scope
 * - Activating swap with a multi-selection uses the entire selection as the
 *   swap source group (matches the existing button-driven flow)
 */

import { asContentId, asLibraryId } from "../types";
import React from "react";
import { act, fireEvent, render, screen } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContentList } from "../components/ContentList";
import { SearchResultsList } from "../components/SearchResultsList";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { useModalStore } from "../store/useModalStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../api", () => ({ createContent: vi.fn(), getContents: vi.fn(), updateContentsPositions: vi.fn() }));

vi.mock("../utils/sound", () => ({ playSound: vi.fn() }));

vi.mock("../components/ScrollEdgeIndicators", () => ({
  TopContentIndicator: () => null,
  MoreContentIndicator: () => null,
}));

vi.mock("../components/ContentList/VirtualizedContentRow", () => ({
  VirtualizedContentRow: (props: { sortedContents: Content[]; index: number; swapSourceContentIds: number[] }) => {
    const content = props.sortedContents[props.index];
    return (
      <div
        data-content-id={content.id}
        data-swap-source={props.swapSourceContentIds.includes(content.id) ? "true" : "false"}
      >
        {content.text_value ?? String(content.id)}
      </div>
    );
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

function seedStores(contents: Content[]) {
  useContentDataStore.setState({ contents, selectedContentId: null });
  useInputModeStore.setState({ inputMode: "normal" });
  useSelectionStore.getState().clearSelection();
  useContentUiStore.getState().clearSharedSwapContentIds();
  useModalStore.getState().closeAllModals();
}

function dispatchActivateSwapEvent(source: "content-list" | "search-results") {
  act(() => {
    window.dispatchEvent(new CustomEvent("content-list:activate-swap", { detail: { source } }));
  });
}

describe("Cmd/Ctrl + S activates swap position mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedStores([]);
  });

  describe("ContentList", () => {
    it("activates swap for a single selected item when the event scope matches", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, text_value: "content-1" }),
        createContent({ id: asContentId(2), position: 1, text_value: "content-2" }),
      ];
      seedStores(contents);

      // Select item 1
      useSelectionStore.getState().selectSingle(asContentId(1), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      expect(screen.getByText("content-1").getAttribute("data-swap-source")).toBe("false");

      dispatchActivateSwapEvent("content-list");

      expect(screen.getByText("content-1").getAttribute("data-swap-source")).toBe("true");
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1]);
      expect(useContentUiStore.getState().sharedSwapSourceLibraryId).toBe(1);
    });

    it("uses the entire multi-selection as the swap source group", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, text_value: "content-1" }),
        createContent({ id: asContentId(2), position: 1, text_value: "content-2" }),
        createContent({ id: asContentId(3), position: 2, text_value: "content-3" }),
      ];
      seedStores(contents);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      dispatchActivateSwapEvent("content-list");

      expect(screen.getByText("content-1").getAttribute("data-swap-source")).toBe("true");
      expect(screen.getByText("content-2").getAttribute("data-swap-source")).toBe("true");
      expect(screen.getByText("content-3").getAttribute("data-swap-source")).toBe("false");
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1, 2]);
    });

    it("ignores events whose scope does not match the current view", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, text_value: "content-1" }),
        createContent({ id: asContentId(2), position: 1, text_value: "content-2" }),
      ];
      seedStores(contents);

      useSelectionStore.getState().selectSingle(asContentId(1), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      dispatchActivateSwapEvent("search-results");

      expect(screen.getByText("content-1").getAttribute("data-swap-source")).toBe("false");
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    });

    it("toggles swap mode off when invoked twice with the same selection", () => {
      const contents = [
        createContent({ id: asContentId(1), position: 0, text_value: "content-1" }),
        createContent({ id: asContentId(2), position: 1, text_value: "content-2" }),
      ];
      seedStores(contents);

      useSelectionStore.getState().selectSingle(asContentId(1), "content-list");

      render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

      dispatchActivateSwapEvent("content-list");
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1]);

      dispatchActivateSwapEvent("content-list");
      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
      expect(screen.getByText("content-1").getAttribute("data-swap-source")).toBe("false");
    });
  });

  describe("SearchResultsList", () => {
    function renderSearchResults(results: Content[]) {
      return render(
        <SearchResultsList
          results={results}
          selectedContentId={null}
          height={200}
          showContentItemTooltip={true}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          onSelectResult={vi.fn()}
        />,
      );
    }

    it("activates swap for a single selected result", () => {
      const contents = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, text_value: "result-one" }),
        createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, text_value: "result-two" }),
      ];
      seedStores(contents);

      useSelectionStore.getState().selectSingle(asContentId(1), "search-results");

      renderSearchResults(contents);

      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);

      dispatchActivateSwapEvent("search-results");

      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1]);
    });

    it("uses the entire multi-selection as the swap source group", () => {
      const contents = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, text_value: "result-one" }),
        createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1, text_value: "result-two" }),
        createContent({ id: asContentId(3), library_id: asLibraryId(1), position: 2, text_value: "result-three" }),
      ];
      seedStores(contents);

      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "search-results");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "search-results");

      renderSearchResults(contents);

      dispatchActivateSwapEvent("search-results");

      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1, 2]);
    });

    it("ignores events whose scope does not match the current view", () => {
      const contents = [createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0, text_value: "result-one" })];
      seedStores(contents);

      useSelectionStore.getState().selectSingle(asContentId(1), "search-results");

      renderSearchResults(contents);

      dispatchActivateSwapEvent("content-list");

      expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    });
  });
});
