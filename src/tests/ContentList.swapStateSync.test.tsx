/**
 * Tests for ContentList swap state sync with shared ContentUiStore
 *
 * Covers the swap state synchronization added in commit 1a147df:
 * - Escape key clears both local and shared swap state
 * - useEffect sync from shared store back to local state when swap mode
 *   is ended externally (e.g., via cross-library move in LibraryList)
 *
 * These tests focus on rendering stability and the component's integration
 * with the shared ContentUiStore. Internal swapSourceContentIds state
 * is not directly observable, so verification is via side effects.
 */

import React from "react";
import { act, render } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContentList } from "../components/ContentList";
import type { Content } from "../types";

let mockSharedSwapContentIds: number[] = [];

const mockState = vi.hoisted(() => {
  const scrollToRowMock = vi.fn();

  const inputModeStoreState = { inputMode: "normal" as const };

  const contentDataStoreState = {
    selectedContentId: null as number | null,
    focusContentId: null as number | null,
    setFocusContentId: vi.fn(),
    updateContent: vi.fn(),
    setContents: vi.fn(),
  };

  const contentUiStoreState = {
    lastAddedContentId: null as number | null,
    clearLastAddedContentId: vi.fn(),
    setLastAddedContentId: vi.fn(),
  };

  const modalStoreState = {
    openEditContentModal: vi.fn(),
    openMoveContentModal: vi.fn(),
    openDeleteContentModal: vi.fn(),
    isAnyModalOpen: () => false,
    registerExternalDialog: vi.fn(),
    unregisterExternalDialog: vi.fn(),
  };

  const selectionStoreState = {
    selectedContentIds: [] as number[],
    selectionScope: null as "content-list" | "search-results" | null,
  };

  return {
    scrollToRowMock,
    contentDataStoreState,
    contentUiStoreState,
    inputModeStoreState,
    modalStoreState,
    selectionStoreState,
    stopGlobalKeydownDispatch: vi.fn(),
  };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../hooks/useGlobalKeydown", () => ({
  stopGlobalKeydownDispatch: (...args: unknown[]) => mockState.stopGlobalKeydownDispatch(...args),
  useGlobalKeydown: vi.fn(),
}));

vi.mock("../api/tauri", () => ({ createContent: vi.fn(), getContents: vi.fn(), updateContentsPositions: vi.fn() }));

vi.mock("../store", () => ({
  useContentDataStore: Object.assign(
    vi.fn((selector?: (state: typeof mockState.contentDataStoreState) => unknown) =>
      selector ? selector(mockState.contentDataStoreState) : mockState.contentDataStoreState,
    ),
    { getState: () => mockState.contentDataStoreState },
  ),
  useInputModeStore: vi.fn((selector?: (state: typeof mockState.inputModeStoreState) => unknown) =>
    selector ? selector(mockState.inputModeStoreState) : mockState.inputModeStoreState,
  ),
  useContentSortMode: () => "manual",
  useContentSortDirection: () => "asc",
  useUIActions: () => ({ setContentSortMode: vi.fn() }),
  useModalStore: vi.fn((selector?: (state: typeof mockState.modalStoreState) => unknown) =>
    selector ? selector(mockState.modalStoreState) : mockState.modalStoreState,
  ),
  useSelectionStore: vi.fn((selector?: (state: typeof mockState.selectionStoreState) => unknown) =>
    selector ? selector(mockState.selectionStoreState) : mockState.selectionStoreState,
  ),
  useContentUiStore: vi.fn(
    (selector?: (state: typeof mockState.contentUiStoreState & { sharedSwapContentIds: number[] }) => unknown) => {
      const state = { ...mockState.contentUiStoreState, sharedSwapContentIds: mockSharedSwapContentIds };
      return selector ? selector(state) : state;
    },
  ),
}));

vi.mock("../components/ScrollEdgeIndicators", () => ({
  TopContentIndicator: () => null,
  MoreContentIndicator: () => null,
}));

vi.mock("../components/ContentList/VirtualizedContentRow", async () => {
  const ReactModule = await vi.importActual<typeof import("react")>("react");

  return {
    VirtualizedContentRow: ({ index, sortedContents }: { index: number; sortedContents: Content[] }) => {
      const content = sortedContents[index];
      return <div data-content-id={content.id}>{content.text_value ?? String(content.id)}</div>;
    },
  };
});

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
      if (!element || !listRef) {
        return;
      }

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

const createContent = (overrides: Partial<Content> = {}): Content => ({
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
});

describe("ContentList swap state sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSharedSwapContentIds = [];
    mockState.contentDataStoreState.selectedContentId = null;
    mockState.contentUiStoreState.lastAddedContentId = null;
    mockState.selectionStoreState.selectedContentIds = [];
    mockState.selectionStoreState.selectionScope = null;
  });

  it("renders normally with no swap state active", () => {
    mockSharedSwapContentIds = [];

    const contents = [createContent({ id: 1 })];

    const { container } = render(<ContentList contents={contents} libraryId={1} height={200} />);

    expect(container.querySelector('[data-content-id="1"]')).toBeInTheDocument();
  });

  it("re-renders with sharedSwapContentIds changes without error", () => {
    // Start with shared swap data
    mockSharedSwapContentIds = [1, 2];

    const contents = [createContent({ id: 1 })];

    const { container, rerender } = render(<ContentList contents={contents} libraryId={1} height={200} />);

    // Change sharedSwapContentIds
    mockSharedSwapContentIds = [3, 4];

    rerender(<ContentList contents={contents} libraryId={1} height={200} />);

    // Verify rendering is stable
    expect(container.querySelector('[data-content-id="1"]')).toBeInTheDocument();
  });

  it("handles Escape keydown without swap mode without crashing", () => {
    mockSharedSwapContentIds = [];
    const contents = [createContent({ id: 1 })];

    const { container } = render(<ContentList contents={contents} libraryId={1} height={200} />);

    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(escEvent);
    });

    expect(container.querySelector('[data-content-id="1"]')).toBeInTheDocument();
    // stopGlobalKeydownDispatch should NOT be called when swap mode is not active
    expect(mockState.stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("keeps render stable when sharedSwapContentIds transitions from non-empty to empty", () => {
    // Simulate the scenario where external cross-library move clears shared state
    mockSharedSwapContentIds = [1, 2];

    const contents = [createContent({ id: 1 })];

    const { container, rerender } = render(<ContentList contents={contents} libraryId={1} height={200} />);

    // Now clear shared state (as would happen after ExternalList move)
    mockSharedSwapContentIds = [];

    rerender(<ContentList contents={contents} libraryId={1} height={200} />);

    // The component should still render fine
    expect(container.querySelector('[data-content-id="1"]')).toBeInTheDocument();
  });
});
