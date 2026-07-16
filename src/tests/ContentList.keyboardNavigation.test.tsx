/**
 * Integration tests for ContentList keyboard navigation selection behavior.
 *
 * Verifies the alignment with the spec:
 * - ArrowUp/Down, Home/End, PageUp/PageDown navigate the list.
 * - PageUp/PageDown jump a fixed number of items and clamp at boundaries.
 * - When in multi-select, navigation keys collapse to a single selection.
 * - Navigation keys NEVER deselect (even when landing on the already-only-selected
 *   item, e.g. Home while at the first row, or any key in a single-item list).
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

// --- Captured row props (unused for keydown but required by the mock) ---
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

function dispatchKeydown(key: string, overrides?: Partial<KeyboardEventInit>): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...overrides });
  window.dispatchEvent(event);
  return event;
}

function seedStores(contents: Content[], selectedContentId: number | null = null) {
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useContentDataStore.setState({ contents, selectedContentId });
  useInputModeStore.setState({ inputMode: "normal" });
  useSelectionStore.getState().clearSelection();
  useContentUiStore.getState().clearSharedSwapContentIds();
  useContentUiStore.getState().clearTransferState();
  useModalStore.getState().closeAllModals();
  // Ensure deterministic manual/asc sort so positions map directly to order.
  useUiPreferencesStore.setState({ contentSortMode: "manual", contentSortDirection: "asc" });
}

function selectSingle(id: number) {
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useContentDataStore.setState({ selectedContentId: id });
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useSelectionStore.getState().setSelectedContentIds([id], "content-list");
}

function selectMulti(ids: number[], anchorId: number) {
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useContentDataStore.setState({ selectedContentId: anchorId });
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useSelectionStore.getState().setSelectedContentIds(ids, "content-list");
}

function selectionSnapshot() {
  return {
    active: useContentDataStore.getState().selectedContentId,
    ids: useSelectionStore.getState().selectedContentIds,
  };
}

describe("ContentList keyboard navigation — never deselects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps = null;
    mockUpdateContentsPositions.mockResolvedValue(undefined);
    seedStores([]);
  });

  it("Home while already at the first row keeps it selected", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 1);
    selectSingle(1);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("Home");
    });

    const { active, ids } = selectionSnapshot();
    expect(active).toBe(1);
    expect(ids).toEqual([1]);
  });

  it("End while already at the last row keeps it selected", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 3);
    selectSingle(3);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("End");
    });

    const { active, ids } = selectionSnapshot();
    expect(active).toBe(3);
    expect(ids).toEqual([3]);
  });

  it("PageUp at the first row keeps it selected", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 1);
    selectSingle(1);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("PageUp");
    });

    const { active, ids } = selectionSnapshot();
    expect(active).toBe(1);
    expect(ids).toEqual([1]);
  });

  it("PageDown at the last row keeps it selected", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 3);
    selectSingle(3);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("PageDown");
    });

    const { active, ids } = selectionSnapshot();
    expect(active).toBe(3);
    expect(ids).toEqual([3]);
  });

  it("ArrowDown in a single-item list keeps it selected", () => {
    const contents = [createContent({ id: asContentId(1), position: 0 })];
    seedStores(contents, 1);
    selectSingle(1);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("ArrowDown");
    });

    const { active, ids } = selectionSnapshot();
    expect(active).toBe(1);
    expect(ids).toEqual([1]);
  });
});

describe("ContentList keyboard navigation — multi-select collapses to single", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps = null;
    mockUpdateContentsPositions.mockResolvedValue(undefined);
    seedStores([]);
  });

  it("ArrowDown collapses a multi-selection to the navigated target", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
      createContent({ id: asContentId(4), position: 3 }),
    ];
    seedStores(contents, 1);
    selectMulti([1, 2, 3], 1);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("ArrowDown");
    });

    const { active, ids } = selectionSnapshot();
    // Anchor is item 1 (index 0); ArrowDown lands on item 2 (index 1).
    expect(active).toBe(2);
    expect(ids).toEqual([2]);
  });

  it("Home collapses a multi-selection to the first row", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 3);
    selectMulti([2, 3], 3);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("Home");
    });

    const { active, ids } = selectionSnapshot();
    expect(active).toBe(1);
    expect(ids).toEqual([1]);
  });
});

describe("ContentList keyboard navigation — basic movement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedRowProps = null;
    mockUpdateContentsPositions.mockResolvedValue(undefined);
    seedStores([]);
  });

  it("ArrowDown moves selection to the next row", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 1);
    selectSingle(1);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("ArrowDown");
    });

    const { active, ids } = selectionSnapshot();
    expect(active).toBe(2);
    expect(ids).toEqual([2]);
  });

  it("Home jumps to the first row", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 3);
    selectSingle(3);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("Home");
    });

    expect(selectionSnapshot().active).toBe(1);
  });

  it("End jumps to the last row", () => {
    const contents = [
      createContent({ id: asContentId(1), position: 0 }),
      createContent({ id: asContentId(2), position: 1 }),
      createContent({ id: asContentId(3), position: 2 }),
    ];
    seedStores(contents, 1);
    selectSingle(1);

    render(<ContentList contents={contents} libraryId={asLibraryId(1)} height={200} />);

    act(() => {
      dispatchKeydown("End");
    });

    expect(selectionSnapshot().active).toBe(3);
  });
});
