import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DndContext } from "@dnd-kit/core";
import { ContentList } from "../components/ContentList";
import type { Content } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { useAppStore } from "../store/useAppStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useModalStore } from "../store/useModalStore";
import { executeContentInsert, executeOrderedContentInsert } from "../utils/insertExecution";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

vi.mock("../utils/insertExecution", async () => {
  const actual = await vi.importActual<typeof import("../utils/insertExecution")>(
    "../utils/insertExecution"
  );

  return {
    ...actual,
    executeContentInsert: vi.fn().mockResolvedValue(null),
    executeOrderedContentInsert: vi.fn().mockResolvedValue(null),
  };
});

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    rapid_id: overrides?.rapid_id ?? overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Example",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    note_text: overrides?.note_text ?? null,
    note_image_path: overrides?.note_image_path ?? null,
    tags: overrides?.tags ?? [],
    is_starred: overrides?.is_starred ?? false,
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? 1,
    updated_at: overrides?.updated_at ?? 1,
  };
}

describe("ContentList multi-select", () => {
  const contents = [
    createContent({ id: 1, rapid_id: 11, text_value: "First item" }),
    createContent({ id: 2, rapid_id: 12, text_value: "Second item" }),
    createContent({ id: 3, rapid_id: 13, text_value: "Third item" }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    useSelectionStore.getState().clearSelection();
    useModalStore.getState().closeAllModals();
    useAppStore.setState({
      contents,
      selectedContentId: null,
      selectedLibraryId: 1,
      inputMode: "normal",
    });
  });

  function renderContentList() {
    return render(
      <DndContext onDragEnd={vi.fn()}>
        <ContentList
          contents={contents}
          libraryId={1}
          height={360}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        />
      </DndContext>
    );
  }

  it("toggles off a single selected item with a plain click", () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');

    expect(firstRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useAppStore.getState().selectedContentId).toBe(1);

    fireEvent.click(firstRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    expect(useSelectionStore.getState().selectionScope).toBeNull();
    expect(useAppStore.getState().selectedContentId).toBeNull();
  });

  it("supports Ctrl multi-select in click order and collapses back to plain single-select", () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useAppStore.getState().selectedContentId).toBe(2);

    fireEvent.click(firstRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useAppStore.getState().selectedContentId).toBe(1);
  });

  it("uses ordered insert when middle-clicking a selected row in a multi-selection", async () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    fireEvent(
      secondRow as HTMLElement,
      new MouseEvent("mousedown", {
        button: 1,
        bubbles: true,
        cancelable: true,
      })
    );

    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith([contents[0], contents[1]]);
    });
    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("uses ordered insert when middle-clicking an earlier selected row in a multi-selection", async () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    const selectedFirstRow = container.querySelector('[data-content-id="1"]');
    expect(selectedFirstRow).not.toBeNull();

    fireEvent(
      selectedFirstRow as HTMLElement,
      new MouseEvent("mousedown", {
        button: 1,
        bubbles: true,
        cancelable: true,
      })
    );

    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith([contents[0], contents[1]]);
    });
    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("collapses multi-selection to a single active item on ArrowDown navigation", () => {
    renderContentList();

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(1, "content-list");
      useSelectionStore.getState().toggleWithCtrl(2, "content-list");
      useAppStore.getState().setSelectedContentId(2);
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })
      );
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([3]);
    expect(useAppStore.getState().selectedContentId).toBe(3);
  });

  it("opens batch delete from a selected row's Delete button", () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    const deleteButtons = container.querySelectorAll('button[aria-label="Delete"]');
    expect(deleteButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(deleteButtons[0] as HTMLButtonElement);

    const modalState = useModalStore.getState();
    expect(modalState.isDeleteContentModalOpen).toBe(true);
    expect(modalState.deletingContentId).toBe(1);
    expect(modalState.deletingContentIds).toEqual([1, 2]);
  });

  it("keeps multi-selection when a selected row context menu is followed by a row click", async () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    fireEvent.contextMenu(secondRow as HTMLElement, { clientX: 160, clientY: 120 });
    await screen.findByTestId("content-item-context-menu");
    fireEvent.mouseDown(secondRow as HTMLElement);
    fireEvent.mouseUp(secondRow as HTMLElement);
    fireEvent.click(secondRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useAppStore.getState().selectedContentId).toBe(2);
  });

  it("switches an unselected row context menu to single selection without toggling it off", async () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');
    const thirdRow = container.querySelector('[data-content-id="3"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();
    expect(thirdRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    fireEvent.contextMenu(thirdRow as HTMLElement, { clientX: 160, clientY: 160 });
    await screen.findByTestId("content-item-context-menu");
    fireEvent.mouseDown(thirdRow as HTMLElement);
    fireEvent.mouseUp(thirdRow as HTMLElement);
    fireEvent.click(thirdRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([3]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useAppStore.getState().selectedContentId).toBe(3);
  });

  it("keeps selection after invoking Move from a selected row context menu", async () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    fireEvent.contextMenu(secondRow as HTMLElement, { clientX: 160, clientY: 120 });
    const menu = await screen.findByTestId("content-item-context-menu");
    fireEvent.click(within(menu).getByRole("button", { name: "Move to Another Library" }));

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2]);
    expect(useModalStore.getState().movingContentIds).toEqual([1, 2]);
  });

  it("pressing Delete opens batch delete for the ordered content-list selection", () => {
    renderContentList();

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(1, "content-list");
      useSelectionStore.getState().toggleWithCtrl(2, "content-list");
      useSelectionStore.getState().toggleWithCtrl(3, "content-list");
      useAppStore.getState().setSelectedContentId(2);
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })
      );
    });

    const modalState = useModalStore.getState();
    expect(modalState.isDeleteContentModalOpen).toBe(true);
    expect(modalState.deletingContentId).toBe(2);
    expect(modalState.deletingContentIds).toEqual([1, 2, 3]);
  });
});
