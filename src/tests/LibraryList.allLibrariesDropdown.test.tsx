import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "./testUtils";
import { DndContext } from "@dnd-kit/core";
import { LibraryList, type Library as LibraryListItem } from "../components/LibraryList";

class ResizeObserverMock {
  observe = vi.fn();
  disconnect = vi.fn();
}

function renderLibraryList(
  overrides?: Partial<{
    selectedLibraryId: string;
    onSelectLibrary: (libraryId: string) => void;
  }>,
) {
  const libraries: LibraryListItem[] = [
    { id: "1", name: "Clipboard History", contentCount: 7, isClipboardHistory: true },
    { id: "2", name: "Work Snippets", contentCount: 3 },
    { id: "3", name: "Personal", contentCount: 12 },
  ];

  const onSelectLibrary = overrides?.onSelectLibrary ?? vi.fn();

  render(
    <DndContext onDragEnd={vi.fn()}>
      <LibraryList
        libraries={libraries}
        selectedLibraryId={overrides?.selectedLibraryId ?? "1"}
        onSelectLibrary={onSelectLibrary}
        onReorder={vi.fn()}
      />
    </DndContext>,
  );

  return { onSelectLibrary };
}

describe("LibraryList all libraries dropdown", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls onCreateLibrary when create button is clicked", () => {
    const onCreateLibrary = vi.fn();

    const libraries: LibraryListItem[] = [
      { id: "1", name: "Clipboard History", contentCount: 7, isClipboardHistory: true },
      { id: "2", name: "Work Snippets", contentCount: 3 },
    ];

    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
          onCreateLibrary={onCreateLibrary}
        />
      </DndContext>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Create New Library" }));
    expect(onCreateLibrary).toHaveBeenCalledTimes(1);
  });

  it("renders the libraries button before the create button", () => {
    const onCreateLibrary = vi.fn();

    const libraries: LibraryListItem[] = [
      { id: "1", name: "Clipboard History", contentCount: 7, isClipboardHistory: true },
      { id: "2", name: "Work Snippets", contentCount: 3 },
    ];

    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
          onCreateLibrary={onCreateLibrary}
        />
      </DndContext>,
    );

    const librariesButton = screen.getByRole("button", { name: "All Libraries" });
    const createButton = screen.getByRole("button", { name: "Create New Library" });

    expect(
      librariesButton.compareDocumentPosition(createButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("opens dropdown and displays all libraries with counts", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "All Libraries" }));

    const dialog = screen.getByRole("dialog", { name: "All Libraries" });
    expect(within(dialog).getByText("Clipboard History")).toBeInTheDocument();
    expect(within(dialog).getByText("Work Snippets")).toBeInTheDocument();
    expect(within(dialog).getByText("Personal")).toBeInTheDocument();
    expect(within(dialog).getByText("(7)")).toBeInTheDocument();
    expect(within(dialog).getByText("(3)")).toBeInTheDocument();
    expect(within(dialog).getByText("(12)")).toBeInTheDocument();
  });

  it("tries to keep the active library tab visible when selection changes", async () => {
    const libraries: LibraryListItem[] = [
      { id: "1", name: "Clipboard History", contentCount: 7, isClipboardHistory: true },
      ...Array.from({ length: 10 }, (_, index) => ({
        id: String(index + 2),
        name: `Library ${index + 2}`,
        contentCount: index + 2,
      })),
    ];

    const { rerender } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>,
    );

    const targetLibraryItem = screen.getByLabelText("Library 11 (11 items)");
    const targetSortableNode = targetLibraryItem.parentElement as HTMLElement | null;
    expect(targetSortableNode).not.toBeNull();

    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(targetSortableNode!, "scrollIntoView", {
      value: scrollIntoViewMock,
      configurable: true,
    });

    rerender(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="11"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>,
    );

    await waitFor(() => {
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        block: "nearest",
        inline: "nearest",
      });
    });
  });

  it("filters libraries by search input", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "All Libraries" }));
    const dialog = screen.getByRole("dialog", { name: "All Libraries" });
    const searchInput = within(dialog).getByRole("textbox", { name: "Search libraries..." });

    fireEvent.change(searchInput, { target: { value: "work" } });

    expect(within(dialog).getByText("Work Snippets")).toBeInTheDocument();
    expect(within(dialog).queryByText("Clipboard History")).toBeNull();
    expect(within(dialog).queryByText("Personal")).toBeNull();
  });

  it("shows top and bottom scroll fades in the all libraries dropdown when the list overflows", async () => {
    const libraries: LibraryListItem[] = Array.from({ length: 12 }, (_, index) => ({
      id: String(index + 1),
      name: `Library ${index + 1}`,
      contentCount: index + 1,
      isClipboardHistory: index === 0,
    }));

    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>,
    );

    fireEvent.click(screen.getByRole("button", { name: "All Libraries" }));

    const dialog = screen.getByRole("dialog", { name: "All Libraries" });
    const scrollContainer = within(dialog).getByRole("list");
    let scrollTop = 0;

    Object.defineProperty(scrollContainer, "scrollTop", {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
      configurable: true,
    });
    Object.defineProperty(scrollContainer, "scrollHeight", {
      value: 480,
      configurable: true,
    });
    Object.defineProperty(scrollContainer, "clientHeight", {
      value: 160,
      configurable: true,
    });

    // Trigger a scroll recalculation so MoreContentIndicator picks up the mocked dimensions
    fireEvent.scroll(scrollContainer);
    await waitFor(() => {
      expect(screen.getByTestId("more-content-indicator")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("top-content-indicator")).not.toBeInTheDocument();

    scrollTop = 40;
    fireEvent.scroll(scrollContainer);

    await waitFor(() => {
      expect(screen.getByTestId("top-content-indicator")).toBeInTheDocument();
    });
  });

  it("selects library from dropdown and closes menu", () => {
    const onSelectLibrary = vi.fn();
    renderLibraryList({ onSelectLibrary });

    fireEvent.click(screen.getByRole("button", { name: "All Libraries" }));
    const dialog = screen.getByRole("dialog", { name: "All Libraries" });
    fireEvent.click(within(dialog).getByText("Work Snippets"));

    expect(onSelectLibrary).toHaveBeenCalledTimes(1);
    expect(onSelectLibrary).toHaveBeenCalledWith("2");
    expect(screen.queryByRole("dialog", { name: "All Libraries" })).toBeNull();
  });

  it("uses panel border and background colors aligned with AI action panel", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "All Libraries" }));
    const dialog = screen.getByRole("dialog", { name: "All Libraries" });

    expect(dialog).toHaveClass("border-border/20");
    expect(dialog).toHaveClass("bg-surface-variant");
  });

  it("closes dropdown when touching outside", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "All Libraries" }));
    expect(screen.getByRole("dialog", { name: "All Libraries" })).toBeInTheDocument();

    fireEvent.touchStart(document.body);
    expect(screen.queryByRole("dialog", { name: "All Libraries" })).toBeNull();
  });
});
