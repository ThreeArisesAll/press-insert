import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DndContext } from "@dnd-kit/core";
import { LibraryList, type Library as LibraryListItem } from "../components/LibraryList";

function renderLibraryList(
  overrides?: Partial<{
    selectedLibraryId: string;
    onSelectLibrary: (libraryId: string) => void;
  }>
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
    </DndContext>
  );

  return { onSelectLibrary };
}

describe("LibraryList all libraries dropdown", () => {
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
      </DndContext>
    );

    fireEvent.click(screen.getByRole("button", { name: "Create library" }));
    expect(onCreateLibrary).toHaveBeenCalledTimes(1);
  });

  it("opens dropdown and displays all libraries with counts", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "Show all libraries" }));

    const dialog = screen.getByRole("dialog", { name: "All libraries" });
    expect(within(dialog).getByText("Clipboard History")).toBeInTheDocument();
    expect(within(dialog).getByText("Work Snippets")).toBeInTheDocument();
    expect(within(dialog).getByText("Personal")).toBeInTheDocument();
    expect(within(dialog).getByText("(7)")).toBeInTheDocument();
    expect(within(dialog).getByText("(3)")).toBeInTheDocument();
    expect(within(dialog).getByText("(12)")).toBeInTheDocument();
  });

  it("filters libraries by search input", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "Show all libraries" }));
    const dialog = screen.getByRole("dialog", { name: "All libraries" });
    const searchInput = within(dialog).getByRole("textbox", { name: "Search all libraries" });

    fireEvent.change(searchInput, { target: { value: "work" } });

    expect(within(dialog).getByText("Work Snippets")).toBeInTheDocument();
    expect(within(dialog).queryByText("Clipboard History")).toBeNull();
    expect(within(dialog).queryByText("Personal")).toBeNull();
  });

  it("selects library from dropdown and closes menu", () => {
    const onSelectLibrary = vi.fn();
    renderLibraryList({ onSelectLibrary });

    fireEvent.click(screen.getByRole("button", { name: "Show all libraries" }));
    const dialog = screen.getByRole("dialog", { name: "All libraries" });
    fireEvent.click(within(dialog).getByText("Work Snippets"));

    expect(onSelectLibrary).toHaveBeenCalledTimes(1);
    expect(onSelectLibrary).toHaveBeenCalledWith("2");
    expect(screen.queryByRole("dialog", { name: "All libraries" })).toBeNull();
  });

  it("uses panel border and background colors aligned with AI action panel", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "Show all libraries" }));
    const dialog = screen.getByRole("dialog", { name: "All libraries" });

    expect(dialog).toHaveClass("border-border/20");
    expect(dialog).toHaveClass("bg-surface-variant");
  });

  it("closes dropdown when touching outside", () => {
    renderLibraryList();

    fireEvent.click(screen.getByRole("button", { name: "Show all libraries" }));
    expect(screen.getByRole("dialog", { name: "All libraries" })).toBeInTheDocument();

    fireEvent.touchStart(document.body);
    expect(screen.queryByRole("dialog", { name: "All libraries" })).toBeNull();
  });
});
