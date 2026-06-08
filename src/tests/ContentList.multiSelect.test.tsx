import { asContentId, asLibraryId } from "../types";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ContentList } from "../components/ContentList";
import { createContent } from "./helpers/contentFactory";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { useContentDataStore } from "../store/useContentDataStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useModalStore } from "../store/useModalStore";
import { executeContentInsert, executeOrderedContentInsert } from "../utils/insertExecution";
import { t } from "./i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../utils/insertExecution", async () => {
  const actual = await vi.importActual<typeof import("../utils/insertExecution")>("../utils/insertExecution");

  return {
    ...actual,
    executeContentInsert: vi.fn().mockResolvedValue(null),
    executeOrderedContentInsert: vi.fn().mockResolvedValue(null),
  };
});

describe("ContentList multi-select", () => {
  const contents = [
    createContent({ id: asContentId(1), rapid_id: asContentId(11), text_value: "First item" }),
    createContent({ id: asContentId(2), rapid_id: asContentId(12), text_value: "Second item" }),
    createContent({ id: asContentId(3), rapid_id: asContentId(13), text_value: "Third item" }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invoke).mockImplementation((command, args) => {
      if (command === "update_content_starred") {
        const input = (args as { input?: { id: number; is_starred: boolean } } | undefined)?.input;
        const currentContents = useContentDataStore.getState().contents;
        const target = currentContents.find((content) => content.id === input?.id) ?? currentContents[0];
        return Promise.resolve({ ...target, is_starred: input?.is_starred ?? !target.is_starred, updated_at: 2 });
      }

      return Promise.resolve(undefined);
    });
    useSelectionStore.getState().clearSelection();
    useModalStore.getState().closeAllModals();
    useContentDataStore.setState({ contents, selectedContentId: null });
    useLibraryStore.setState({ selectedLibraryId: asLibraryId(1) });
    useInputModeStore.setState({ inputMode: "normal" });
  });

  function renderContentList(customContents = contents) {
    useContentDataStore.setState({ contents: customContents, selectedContentId: null });
    useLibraryStore.setState({ selectedLibraryId: asLibraryId(1) });
    useInputModeStore.setState({ inputMode: "normal" });

    return render(
      <ContentList contents={customContents} libraryId={asLibraryId(1)} height={360} aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG} />,
    );
  }

  async function renderSelectedContextMenu(actionRowId = 2) {
    const renderResult = renderContentList();
    const firstRow = renderResult.container.querySelector('[data-content-id="1"]');
    const secondRow = renderResult.container.querySelector('[data-content-id="2"]');
    const actionRow = renderResult.container.querySelector(`[data-content-id="${actionRowId}"]`);

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();
    expect(actionRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });
    fireEvent.contextMenu(actionRow as HTMLElement, { clientX: 160, clientY: 120 });

    return {
      ...renderResult,
      actionRow: actionRow as HTMLElement,
      menu: await screen.findByTestId("content-item-context-menu"),
    };
  }

  function expectContentListSelectionPreserved() {
    expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useContentDataStore.getState().selectedContentId).toBe(2);
  }

  function clickActionRow(actionRow: HTMLElement) {
    fireEvent.mouseDown(actionRow);
    fireEvent.mouseUp(actionRow);
    fireEvent.click(actionRow);
  }

  it("toggles off a single selected item with a plain click", () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');

    expect(firstRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useContentDataStore.getState().selectedContentId).toBe(1);

    fireEvent.click(firstRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    expect(useSelectionStore.getState().selectionScope).toBeNull();
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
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
    expect(useContentDataStore.getState().selectedContentId).toBe(2);

    fireEvent.click(firstRow as HTMLElement);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("uses ordered insert when middle-clicking a selected row in a multi-selection", async () => {
    const { container } = renderContentList();
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });

    fireEvent(secondRow as HTMLElement, new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }));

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
      new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }),
    );

    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith([contents[0], contents[1]]);
    });
    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("collapses multi-selection to a single active item on ArrowDown navigation", () => {
    renderContentList();

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useContentDataStore.getState().setSelectedContentId(asContentId(2));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([3]);
    expect(useContentDataStore.getState().selectedContentId).toBe(3);
  });

  it("supports Home and End navigation while collapsing multi-selection to a single row", () => {
    renderContentList();

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useContentDataStore.getState().setSelectedContentId(asContentId(2));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1]);
    expect(useContentDataStore.getState().selectedContentId).toBe(1);

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useContentDataStore.getState().setSelectedContentId(asContentId(2));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([3]);
    expect(useContentDataStore.getState().selectedContentId).toBe(3);
  });

  it("supports PageUp and PageDown jump navigation from empty selection and clamps at boundaries", () => {
    const longContents = Array.from({ length: 15 }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, rapid_id: index + 1, text_value: `Item ${index + 1}`, position: index }),
    );

    renderContentList(longContents);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([10]);
    expect(useContentDataStore.getState().selectedContentId).toBe(10);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([15]);
    expect(useContentDataStore.getState().selectedContentId).toBe(15);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([5]);
    expect(useContentDataStore.getState().selectedContentId).toBe(5);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1]);
    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("collapses multi-selection to a single active item on PageDown navigation", () => {
    const longContents = Array.from({ length: 15 }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 1, rapid_id: index + 1, text_value: `Item ${index + 1}`, position: index }),
    );

    renderContentList(longContents);

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(3), "content-list");
      useContentDataStore.getState().setSelectedContentId(asContentId(3));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([13]);
    expect(useContentDataStore.getState().selectedContentId).toBe(13);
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
    expect(modalState.isModalOpen("deleteContent")).toBe(true);
    expect(modalState.getModalParams("deleteContent")?.contentId).toBe(1);
    expect(modalState.getModalParams("deleteContent")?.contentIds).toEqual([1, 2]);
  });

  it("keeps the current list order when starring a reverse-selected block", async () => {
    const customContents = [
      createContent({ id: asContentId(1), rapid_id: asContentId(11), text_value: "First item", position: 0 }),
      createContent({ id: asContentId(2), rapid_id: asContentId(12), text_value: "Second item", position: 1 }),
      createContent({ id: asContentId(3), rapid_id: asContentId(13), text_value: "Third item", position: 2 }),
    ];
    const { container } = renderContentList(customContents);
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(within(firstRow as HTMLElement).getByRole("button", { name: "Star" }));

    await waitFor(() => {
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(1, "update_content_starred", {
        input: { id: asContentId(1), is_starred: true },
      });
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(2, "update_content_starred", {
        input: { id: asContentId(2), is_starred: true },
      });
    });

    expect(useContentDataStore.getState().contents).toEqual([
      expect.objectContaining({ id: asContentId(1), is_starred: true, position: 0 }),
      expect.objectContaining({ id: asContentId(2), is_starred: true, position: 1 }),
      expect.objectContaining({ id: asContentId(3), is_starred: false, position: 2 }),
    ]);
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
    expect(useContentDataStore.getState().selectedContentId).toBe(2);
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
    expect(useContentDataStore.getState().selectedContentId).toBe(3);
  });

  it("keeps selection after invoking Move from a selected row context menu", async () => {
    const { actionRow, menu } = await renderSelectedContextMenu();
    const actionButton = within(menu).getByRole("button", { name: "Move to Another Library" });
    fireEvent.mouseDown(actionButton);
    expectContentListSelectionPreserved();
    fireEvent.click(actionButton);
    clickActionRow(actionRow);

    expectContentListSelectionPreserved();
    expect(useModalStore.getState().getModalParams("moveContent")?.contentIds).toEqual([1, 2]);
  });

  it("keeps selection after invoking Star from a selected row context menu", async () => {
    const { actionRow, menu } = await renderSelectedContextMenu();
    const actionButton = within(menu).getByRole("button", { name: "Star" });
    fireEvent.mouseDown(actionButton);
    expectContentListSelectionPreserved();
    fireEvent.click(actionButton);
    clickActionRow(actionRow);

    expectContentListSelectionPreserved();
  });

  it("uses neutral star wording in the context menu for mixed selection state", async () => {
    const mixedContents = [
      createContent({ id: asContentId(1), rapid_id: asContentId(11), text_value: "First item", is_starred: true, position: 0 }),
      createContent({ id: asContentId(2), rapid_id: asContentId(12), text_value: "Second item", is_starred: false, position: 1 }),
      createContent({ id: asContentId(3), rapid_id: asContentId(13), text_value: "Third item", is_starred: false, position: 2 }),
    ];
    const { container } = renderContentList(mixedContents);
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });
    fireEvent.contextMenu(secondRow as HTMLElement, { clientX: 160, clientY: 120 });

    const menu = await screen.findByTestId("content-item-context-menu");
    expect(within(menu).getByRole("button", { name: t("contentItem.toggleStarStatusTooltip") })).toBeInTheDocument();
  });

  it("keeps selection after invoking Edit from a selected row context menu", async () => {
    const { actionRow, menu } = await renderSelectedContextMenu();
    const actionButton = within(menu).getByRole("button", { name: "Edit" });
    fireEvent.mouseDown(actionButton);
    expectContentListSelectionPreserved();
    fireEvent.click(actionButton);
    clickActionRow(actionRow);

    expectContentListSelectionPreserved();
    expect(useModalStore.getState().isModalOpen("editContent")).toBe(true);
    expect(useModalStore.getState().getModalParams("editContent")?.contentId).toBe(2);
  });

  it("keeps selection after invoking Insert from a selected row context menu", async () => {
    const { actionRow, menu } = await renderSelectedContextMenu();
    const actionButton = within(menu).getByRole("button", { name: "Insert" });
    fireEvent.mouseDown(actionButton);
    expectContentListSelectionPreserved();
    fireEvent.click(actionButton);
    clickActionRow(actionRow);

    expectContentListSelectionPreserved();
    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith([contents[0], contents[1]]);
    });
    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("keeps selection after invoking AI Actions from a selected row context menu", async () => {
    const { actionRow, menu } = await renderSelectedContextMenu();
    const actionButton = within(menu).getByRole("button", { name: "AI Actions" });
    fireEvent.mouseDown(actionButton);
    expectContentListSelectionPreserved();
    fireEvent.click(actionButton);
    expect(screen.getByTestId("content-item-context-ai-submenu")).toBeInTheDocument();
    clickActionRow(actionRow);

    expectContentListSelectionPreserved();
  });

  it("keeps selection after invoking Delete from a selected row context menu", async () => {
    const { actionRow, menu } = await renderSelectedContextMenu();
    const actionButton = within(menu).getByRole("button", { name: "Delete" });
    fireEvent.mouseDown(actionButton);
    expectContentListSelectionPreserved();
    fireEvent.click(actionButton);
    clickActionRow(actionRow);

    expectContentListSelectionPreserved();
    expect(useModalStore.getState().isModalOpen("deleteContent")).toBe(true);
    expect(useModalStore.getState().getModalParams("deleteContent")?.contentIds).toEqual([1, 2]);
  });

  it("pressing Delete opens batch delete for the ordered content-list selection", () => {
    renderContentList();

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(3), "content-list");
      useContentDataStore.getState().setSelectedContentId(asContentId(2));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    });

    const modalState = useModalStore.getState();
    expect(modalState.isModalOpen("deleteContent")).toBe(true);
    expect(modalState.getModalParams("deleteContent")?.contentId).toBe(2);
    expect(modalState.getModalParams("deleteContent")?.contentIds).toEqual([1, 2, 3]);
  });
});
