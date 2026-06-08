import { asContentId, asLibraryId } from "../types";
import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SearchResultsList } from "../components/SearchResultsList";
import { ROW_GAP, TEXT_ROW_HEIGHT } from "../components/ContentList/constants";
import { useQuickInsertKeyHandler } from "../hooks/useQuickInsertKeyHandler";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { Content } from "../types";
import { createTestContent as createContent } from "./helpers/searchTestData";
import { executeContentInsert, executeOrderedContentInsert } from "../utils/insertExecution";
import { filterContentsForSearch } from "../utils/contentSearch";
import { useContentDataStore, useModalStore, useInputModeStore } from "../store";
import { useSelectionStore } from "../store/useSelectionStore";
import { selectSingleContentInStores, toggleCtrlSelectedContentInStores } from "../store/selectedContentSync";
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

// Component-level coverage lives here. SearchResultsList should consume the
// already-sorted results it receives and only vary star-write sequencing by mode.
describe("SearchResultsList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invoke).mockImplementation((command, args) => {
      if (command === "check_file_exists") return Promise.resolve(true);
      if (command === "update_content_starred") {
        const input = (args as { input?: { id: number; is_starred: boolean } } | undefined)?.input;
        const currentContents = useContentDataStore.getState().contents;
        const target = currentContents.find((content) => content.id === input?.id) ?? currentContents[0];
        return Promise.resolve({ ...target, is_starred: input?.is_starred ?? !target.is_starred, updated_at: 2 });
      }

      return Promise.resolve(undefined);
    });
    useModalStore.getState().closeAllModals();
    useContentDataStore.setState({ contents: [] });
    useInputModeStore.setState({ inputMode: "normal" });
    useContentDataStore.setState({ selectedContentId: null, contents: [] });
    useSelectionStore.getState().clearSelection();
  });

  it("renders empty state when no result exists", () => {
    render(
      <SearchResultsList
        results={[]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    expect(screen.getByText("No matching content found.")).toBeInTheDocument();
  });

  it("renders original content item style with action buttons and keeps select behavior", () => {
    const onSelectResult = vi.fn();
    const content = createContent({
      id: asContentId(11),
      rapid_id: asContentId(23),
      content_type: "text",
      text_value: "Raw snippet text",
    });

    const { container } = render(
      <SearchResultsList
        results={[content]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={onSelectResult}
      />,
    );

    expect(screen.getByText("23")).toBeInTheDocument();
    expect(screen.getByText("Raw snippet text")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();

    const row = container.querySelector('[data-content-id="11"]');
    expect(row).not.toBeNull();
    fireEvent.click(row as HTMLElement);
    expect(onSelectResult).toHaveBeenCalledWith(content, { ctrlKey: false, shiftKey: false });
  });

  it("uses background-colored text and buttons for selected rows", () => {
    const content = createContent({
      id: asContentId(14),
      rapid_id: asContentId(14),
      content_type: "text",
      text_value: "Selected snippet",
    });

    render(
      <SearchResultsList
        results={[content]}
        selectedContentId={asContentId(14)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    expect(screen.getByText("Selected snippet").className).toContain("text-background");
    expect(screen.getByRole("button", { name: "Edit" }).className).toContain("text-background");
    expect(screen.getByRole("button", { name: "Edit" }).className).toContain("hover:text-foreground");
  });

  it("uses background-colored note text for selected media rows", async () => {
    const content = createContent({
      id: asContentId(15),
      rapid_id: asContentId(15),
      content_type: "file",
      file_path: "/tmp/note.png",
      note_text: "Selected note",
    });

    render(
      <SearchResultsList
        results={[content]}
        selectedContentId={asContentId(15)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    await waitFor(
      () => {
        expect(screen.getByText("Selected note")).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
    expect(screen.getByText("Selected note").className).toContain("text-foreground");
  });

  it.each([
    {
      label: "image",
      content: createContent({
        id: asContentId(16),
        rapid_id: asContentId(16),
        content_type: "file",
        file_path: "C:/tmp/search-preview.png",
      }),
      buttonName: "Click to preview file",
      dialogName: "File Preview",
    },
    {
      label: "video",
      content: createContent({
        id: asContentId(17),
        rapid_id: asContentId(17),
        content_type: "file",
        file_path: "C:/tmp/search-preview.mp4",
      }),
      buttonName: "Click to preview file",
      dialogName: "File Preview",
    },
    {
      label: "audio",
      content: createContent({
        id: asContentId(18),
        rapid_id: asContentId(18),
        content_type: "file",
        file_path: "C:/tmp/search-preview.mp3",
      }),
      buttonName: "Click to preview file",
      dialogName: "File Preview",
    },
  ])(
    "keeps ordered selection unchanged when opening and overlay-closing a $label preview",
    async ({ content, buttonName, dialogName }) => {
      const onSelectResult = vi.fn();
      const selectedContentIds = [content.id, 102];
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      useSelectionStore.getState().selectSingle(selectedContentIds[0], "search-results");
      useSelectionStore.getState().toggleWithCtrl(asContentId(102), "search-results");

      render(
        <SearchResultsList
          results={[
            content,
            createContent({
              id: asContentId(102),
              rapid_id: asContentId(102),
              content_type: "text",
              text_value: "Selected peer",
            }),
          ]}
          selectedContentId={asContentId(102)}
          height={320}
          showContentItemTooltip={true}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          onSelectResult={onSelectResult}
        />,
      );

      const previewButton = await screen.findByRole("button", { name: buttonName }, { timeout: 3000 });
      fireEvent.pointerDown(previewButton);
      fireEvent.click(previewButton);

      const previewDialog = await screen.findByRole("dialog", { name: dialogName });
      expect(onSelectResult).not.toHaveBeenCalled();
      expect(useSelectionStore.getState().selectedContentIds).toEqual(selectedContentIds);
      expect(useSelectionStore.getState().selectionScope).toBe("search-results");

      fireEvent.mouseDown(previewDialog);
      fireEvent.click(previewDialog);
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: dialogName })).not.toBeInTheDocument();
      });

      expect(onSelectResult).not.toHaveBeenCalled();
      expect(useSelectionStore.getState().selectedContentIds).toEqual(selectedContentIds);
      expect(useSelectionStore.getState().selectionScope).toBe("search-results");
    },
  );

  it("opens edit modal when clicking action button in search result row", () => {
    const content = createContent({
      id: asContentId(21),
      rapid_id: asContentId(21),
      content_type: "text",
      text_value: "Editable row",
    });

    render(
      <SearchResultsList
        results={[content]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const modalState = useModalStore.getState();
    expect(modalState.isModalOpen("editContent")).toBe(true);
    expect(modalState.getModalParams("editContent")?.contentId).toBe(21);
  });

  it("opens move modal with the full ordered search selection when clicking Move on a selected row", () => {
    const contents = [
      createContent({ id: asContentId(31), rapid_id: asContentId(31), text_value: "First" }),
      createContent({ id: asContentId(32), rapid_id: asContentId(32), text_value: "Second" }),
      createContent({ id: asContentId(33), rapid_id: asContentId(33), text_value: "Third" }),
    ];

    act(() => {
      selectSingleContentInStores(asContentId(31), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(32), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(33), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(33)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="32"]');
    expect(secondRow).not.toBeNull();

    fireEvent.click(within(secondRow as HTMLElement).getByRole("button", { name: "Move to Another Library" }));

    const modalState = useModalStore.getState();
    expect(modalState.isModalOpen("moveContent")).toBe(true);
    expect(modalState.getModalParams("moveContent")?.contentId).toBe(32);
    expect(modalState.getModalParams("moveContent")?.contentIds).toEqual([31, 32, 33]);
  });

  it("opens delete modal with the full ordered search selection when clicking Delete on a selected row", () => {
    const contents = [
      createContent({ id: asContentId(41), rapid_id: asContentId(41), text_value: "First" }),
      createContent({ id: asContentId(42), rapid_id: asContentId(42), text_value: "Second" }),
      createContent({ id: asContentId(43), rapid_id: asContentId(43), text_value: "Third" }),
    ];

    act(() => {
      selectSingleContentInStores(asContentId(41), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(42), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(43), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(43)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="42"]');
    expect(secondRow).not.toBeNull();

    fireEvent.click(within(secondRow as HTMLElement).getByRole("button", { name: "Delete" }));

    const modalState = useModalStore.getState();
    expect(modalState.isModalOpen("deleteContent")).toBe(true);
    expect(modalState.getModalParams("deleteContent")?.contentId).toBe(42);
    expect(modalState.getModalParams("deleteContent")?.contentIds).toEqual([41, 42, 43]);
  });

  it("keeps the current search-result order when starring a reverse-selected block", async () => {
    const contents = [
      createContent({ id: asContentId(51), rapid_id: asContentId(51), text_value: "First", position: 0 }),
      createContent({ id: asContentId(52), rapid_id: asContentId(52), text_value: "Second", position: 1 }),
      createContent({ id: asContentId(53), rapid_id: asContentId(53), text_value: "Third", position: 2 }),
    ];

    act(() => {
      useContentDataStore.setState({ contents });
      useInputModeStore.setState({ inputMode: "normal" });
      selectSingleContentInStores(asContentId(52), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(51), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(52)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const firstRow = container.querySelector('[data-content-id="51"]');
    expect(firstRow).not.toBeNull();

    let updatedAtCounter = 100;
    vi.mocked(invoke).mockImplementation((command, args) => {
      if (command === "update_content_starred") {
        const input = (args as { input?: { id: number; is_starred: boolean } } | undefined)?.input;
        const currentContents = useContentDataStore.getState().contents;
        const target = currentContents.find((content) => content.id === input?.id) ?? currentContents[0];
        return Promise.resolve({
          ...target,
          is_starred: input?.is_starred ?? !target.is_starred,
          updated_at: updatedAtCounter++,
        });
      }

      return Promise.resolve(undefined);
    });

    fireEvent.click(within(firstRow as HTMLElement).getByRole("button", { name: "Star" }));

    await waitFor(() => {
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(1, "update_content_starred", {
        input: { id: asContentId(52), is_starred: true },
      });
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(2, "update_content_starred", {
        input: { id: asContentId(51), is_starred: true },
      });
    });

    expect(useContentDataStore.getState().contents).toEqual([
      expect.objectContaining({ id: asContentId(51), is_starred: true, position: 0 }),
      expect.objectContaining({ id: asContentId(52), is_starred: true, position: 1 }),
      expect.objectContaining({ id: asContentId(53), is_starred: false, position: 2 }),
    ]);

    expect(
      filterContentsForSearch(
        useContentDataStore.getState().contents,
        { query: "", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
        new Map([[1, "Library 1"]]),
      ).map((content) => content.id),
    ).toEqual([51, 52, 53]);
  });

  it("keeps current-scope manual ordering without reversing star updates", async () => {
    const contents = [
      createContent({
        id: asContentId(61),
        rapid_id: asContentId(61),
        text_value: "First",
        position: 0,
        updated_at: 10,
      }),
      createContent({
        id: asContentId(62),
        rapid_id: asContentId(62),
        text_value: "Second",
        position: 1,
        updated_at: 20,
      }),
      createContent({
        id: asContentId(63),
        rapid_id: asContentId(63),
        text_value: "Third",
        position: 2,
        updated_at: 30,
      }),
    ];

    act(() => {
      useContentDataStore.setState({ contents });
      useInputModeStore.setState({ inputMode: "normal" });
      selectSingleContentInStores(asContentId(62), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(61), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(62)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        sortMode="current-library-manual"
        onSelectResult={vi.fn()}
      />,
    );

    const firstRow = container.querySelector('[data-content-id="61"]');
    expect(firstRow).not.toBeNull();

    let updatedAtCounter = 100;
    vi.mocked(invoke).mockImplementation((command, args) => {
      if (command === "update_content_starred") {
        const input = (args as { input?: { id: number; is_starred: boolean } } | undefined)?.input;
        const currentContents = useContentDataStore.getState().contents;
        const target = currentContents.find((content) => content.id === input?.id) ?? currentContents[0];
        return Promise.resolve({
          ...target,
          is_starred: input?.is_starred ?? !target.is_starred,
          updated_at: updatedAtCounter++,
        });
      }

      return Promise.resolve(undefined);
    });

    fireEvent.click(within(firstRow as HTMLElement).getByRole("button", { name: "Star" }));

    await waitFor(() => {
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(1, "update_content_starred", {
        input: { id: asContentId(61), is_starred: true },
      });
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(2, "update_content_starred", {
        input: { id: asContentId(62), is_starred: true },
      });
    });

    expect(
      filterContentsForSearch(
        useContentDataStore.getState().contents,
        { query: "", scope: "current", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
        new Map([[1, "Library 1"]]),
      ).map((content) => content.id),
    ).toEqual([61, 62, 63]);
  });

  it("uses explicit global-search-recent mode to reverse batch star updates", async () => {
    const contents = [
      createContent({ id: asContentId(71), rapid_id: asContentId(71), text_value: "First", position: 0 }),
      createContent({ id: asContentId(72), rapid_id: asContentId(72), text_value: "Second", position: 1 }),
      createContent({ id: asContentId(73), rapid_id: asContentId(73), text_value: "Third", position: 2 }),
    ];

    act(() => {
      useContentDataStore.setState({ contents });
      useInputModeStore.setState({ inputMode: "normal" });
      selectSingleContentInStores(asContentId(72), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(71), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(72)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        sortMode="global-search-recent"
        onSelectResult={vi.fn()}
      />,
    );

    const firstRow = container.querySelector('[data-content-id="71"]');
    expect(firstRow).not.toBeNull();

    let updatedAtCounter = 200;
    vi.mocked(invoke).mockImplementation((command, args) => {
      if (command === "update_content_starred") {
        const input = (args as { input?: { id: number; is_starred: boolean } } | undefined)?.input;
        const currentContents = useContentDataStore.getState().contents;
        const target = currentContents.find((content) => content.id === input?.id) ?? currentContents[0];
        return Promise.resolve({
          ...target,
          is_starred: input?.is_starred ?? !target.is_starred,
          updated_at: updatedAtCounter++,
        });
      }

      return Promise.resolve(undefined);
    });

    fireEvent.click(within(firstRow as HTMLElement).getByRole("button", { name: "Star" }));

    await waitFor(() => {
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(1, "update_content_starred", {
        input: { id: asContentId(72), is_starred: true },
      });
      expect(vi.mocked(invoke)).toHaveBeenNthCalledWith(2, "update_content_starred", {
        input: { id: asContentId(71), is_starred: true },
      });
    });
  });

  it("renders rows in the provided results order without re-sorting by sortMode", () => {
    const globalOrderedResults = [
      createContent({
        id: asContentId(82),
        rapid_id: asContentId(82),
        text_value: "Newer global result",
        position: 5,
        updated_at: 20,
      }),
      createContent({
        id: asContentId(81),
        rapid_id: asContentId(81),
        text_value: "Older global result",
        position: 0,
        updated_at: 10,
      }),
    ];

    const { container, rerender } = render(
      <SearchResultsList
        results={globalOrderedResults}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        sortMode="global-search-recent"
        onSelectResult={vi.fn()}
      />,
    );

    expect(
      Array.from(container.querySelectorAll("[data-content-id]")).map((row) => row.getAttribute("data-content-id")),
    ).toEqual(["82", "81"]);

    const currentOrderedResults = [
      createContent({
        id: asContentId(81),
        rapid_id: asContentId(81),
        text_value: "Manual first result",
        position: 0,
        updated_at: 10,
      }),
      createContent({
        id: asContentId(82),
        rapid_id: asContentId(82),
        text_value: "Manual second result",
        position: 5,
        updated_at: 20,
      }),
    ];

    rerender(
      <SearchResultsList
        results={currentOrderedResults}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        sortMode="current-library-manual"
        onSelectResult={vi.fn()}
      />,
    );

    expect(
      Array.from(container.querySelectorAll("[data-content-id]")).map((row) => row.getAttribute("data-content-id")),
    ).toEqual(["81", "82"]);
  });

  it("uses neutral star wording for mixed search-result selection", async () => {
    const contents = [
      createContent({ id: asContentId(61), rapid_id: asContentId(61), text_value: "First", is_starred: true }),
      createContent({ id: asContentId(62), rapid_id: asContentId(62), text_value: "Second", is_starred: false }),
      createContent({ id: asContentId(63), rapid_id: asContentId(63), text_value: "Third", is_starred: false }),
    ];

    act(() => {
      useContentDataStore.setState({ contents });
      useInputModeStore.setState({ inputMode: "normal" });
      selectSingleContentInStores(asContentId(61), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(62), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(62)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="62"]');
    expect(secondRow).not.toBeNull();

    fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
    const menu = await screen.findByTestId("content-item-context-menu");

    expect(within(menu).getByRole("button", { name: t("contentItem.toggleStarStatusTooltip") })).toBeInTheDocument();
  });

  it("opens move modal with the full ordered search selection from the context menu", async () => {
    const contents = [
      createContent({ id: asContentId(81), rapid_id: asContentId(81), text_value: "First" }),
      createContent({ id: asContentId(82), rapid_id: asContentId(82), text_value: "Second" }),
      createContent({ id: asContentId(83), rapid_id: asContentId(83), text_value: "Third" }),
    ];

    act(() => {
      selectSingleContentInStores(asContentId(81), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(82), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(83), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(83)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="82"]');
    expect(secondRow).not.toBeNull();

    fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
    const menu = await screen.findByTestId("content-item-context-menu");
    act(() => {
      selectSingleContentInStores(asContentId(82), "search-results");
    });
    await waitFor(() => {
      expect(useSelectionStore.getState().selectedContentIds).toEqual([82]);
    });

    fireEvent.click(within(menu).getByRole("button", { name: "Move to Another Library" }));

    const modalState = useModalStore.getState();
    expect(modalState.isModalOpen("moveContent")).toBe(true);
    expect(modalState.getModalParams("moveContent")?.contentId).toBe(82);
    expect(modalState.getModalParams("moveContent")?.contentIds).toEqual([81, 82, 83]);
  });

  it("inserts the full ordered search selection from the context menu", async () => {
    const first = createContent({ id: asContentId(84), rapid_id: asContentId(84), text_value: "First" });
    const second = createContent({ id: asContentId(85), rapid_id: asContentId(85), text_value: "Second" });
    const third = createContent({ id: asContentId(86), rapid_id: asContentId(86), text_value: "Third" });
    const contents = [first, second, third];

    act(() => {
      selectSingleContentInStores(asContentId(84), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(85), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(86), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(86)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="85"]');
    expect(secondRow).not.toBeNull();

    fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
    const menu = await screen.findByTestId("content-item-context-menu");
    act(() => {
      selectSingleContentInStores(asContentId(85), "search-results");
    });
    await waitFor(() => {
      expect(useSelectionStore.getState().selectedContentIds).toEqual([85]);
    });

    fireEvent.click(within(menu).getByRole("button", { name: "Insert" }));

    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith([first, second, third]);
    });
    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("opens delete modal with the full ordered search selection from the context menu", async () => {
    const contents = [
      createContent({ id: asContentId(91), rapid_id: asContentId(91), text_value: "First" }),
      createContent({ id: asContentId(92), rapid_id: asContentId(92), text_value: "Second" }),
      createContent({ id: asContentId(93), rapid_id: asContentId(93), text_value: "Third" }),
    ];

    act(() => {
      selectSingleContentInStores(asContentId(91), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(92), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(93), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(93)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="92"]');
    expect(secondRow).not.toBeNull();

    fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
    const menu = await screen.findByTestId("content-item-context-menu");
    act(() => {
      selectSingleContentInStores(asContentId(92), "search-results");
    });
    await waitFor(() => {
      expect(useSelectionStore.getState().selectedContentIds).toEqual([92]);
    });

    fireEvent.click(within(menu).getByRole("button", { name: "Delete" }));

    const modalState = useModalStore.getState();
    expect(modalState.isModalOpen("deleteContent")).toBe(true);
    expect(modalState.getModalParams("deleteContent")?.contentId).toBe(92);
    expect(modalState.getModalParams("deleteContent")?.contentIds).toEqual([91, 92, 93]);
  });

  it("keeps search selection during context menu action mouse down", async () => {
    const contents = [
      createContent({ id: asContentId(94), rapid_id: asContentId(94), text_value: "First" }),
      createContent({ id: asContentId(95), rapid_id: asContentId(95), text_value: "Second" }),
      createContent({ id: asContentId(96), rapid_id: asContentId(96), text_value: "Third" }),
    ];

    act(() => {
      selectSingleContentInStores(asContentId(94), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(95), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(96), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(96)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="95"]');
    expect(secondRow).not.toBeNull();

    fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
    const menu = await screen.findByTestId("content-item-context-menu");
    const actionButton = within(menu).getByRole("button", { name: "Delete" });
    fireEvent.mouseDown(actionButton);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([94, 95, 96]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");

    fireEvent.click(actionButton);

    const modalState = useModalStore.getState();
    expect(modalState.getModalParams("deleteContent")?.contentIds).toEqual([94, 95, 96]);
  });

  it("keeps search multi-selection when a selected row context menu is followed by a row click", async () => {
    const contents = [
      createContent({ id: asContentId(101), rapid_id: asContentId(101), text_value: "First" }),
      createContent({ id: asContentId(102), rapid_id: asContentId(102), text_value: "Second" }),
      createContent({ id: asContentId(103), rapid_id: asContentId(103), text_value: "Third" }),
    ];
    const handleSelectResult = (content: Content, options?: { ctrlKey?: boolean }) => {
      if (options?.ctrlKey) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        return;
      }

      selectSingleContentInStores(content.id, "search-results");
    };

    act(() => {
      selectSingleContentInStores(asContentId(101), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(102), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(103), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(103)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={handleSelectResult}
      />,
    );

    const secondRow = container.querySelector('[data-content-id="102"]');
    expect(secondRow).not.toBeNull();

    fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
    await screen.findByTestId("content-item-context-menu");
    fireEvent.mouseDown(secondRow as Element);
    fireEvent.mouseUp(secondRow as Element);
    fireEvent.click(secondRow as Element);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([101, 102, 103]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
  });

  it("switches an unselected search row context menu to single selection without toggling it off", async () => {
    const contents = [
      createContent({ id: asContentId(111), rapid_id: asContentId(111), text_value: "First" }),
      createContent({ id: asContentId(112), rapid_id: asContentId(112), text_value: "Second" }),
      createContent({ id: asContentId(113), rapid_id: asContentId(113), text_value: "Third" }),
    ];
    const handleSelectResult = (content: Content, options?: { ctrlKey?: boolean }) => {
      if (options?.ctrlKey) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        return;
      }

      selectSingleContentInStores(content.id, "search-results");
    };

    act(() => {
      selectSingleContentInStores(asContentId(111), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(112), "search-results");
    });

    const { container } = render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(112)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={handleSelectResult}
      />,
    );

    const thirdRow = container.querySelector('[data-content-id="113"]');
    expect(thirdRow).not.toBeNull();

    fireEvent.contextMenu(thirdRow as Element, { clientX: 160, clientY: 160 });
    await screen.findByTestId("content-item-context-menu");
    fireEvent.mouseDown(thirdRow as Element);
    fireEvent.mouseUp(thirdRow as Element);
    fireEvent.click(thirdRow as Element);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([113]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
  });

  it("does not trigger row selection when activating action button with keyboard", () => {
    const onSelectResult = vi.fn();
    const content = createContent({
      id: asContentId(22),
      rapid_id: asContentId(22),
      content_type: "text",
      text_value: "Keyboard action row",
    });

    render(
      <SearchResultsList
        results={[content]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={onSelectResult}
      />,
    );

    const editButton = screen.getByRole("button", { name: "Edit" });
    editButton.focus();
    fireEvent.keyDown(editButton, { key: "Enter" });
    expect(onSelectResult).not.toHaveBeenCalled();
  });

  it("passes Ctrl-click intent through row selection", () => {
    const onSelectResult = vi.fn();
    const content = createContent({
      id: asContentId(23),
      rapid_id: asContentId(23),
      content_type: "text",
      text_value: "Ctrl target",
    });

    const { container } = render(
      <SearchResultsList
        results={[content]}
        selectedContentId={asContentId(23)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={onSelectResult}
      />,
    );

    const row = container.querySelector('[data-content-id="23"]');
    expect(row).not.toBeNull();
    fireEvent.click(row as HTMLElement, { ctrlKey: true });

    expect(onSelectResult).toHaveBeenCalledWith(content, { ctrlKey: true, shiftKey: false });
  });

  it("supports global ArrowDown and ArrowUp navigation with wrap-around", () => {
    const first = createContent({ id: asContentId(31), rapid_id: asContentId(31), text_value: "First row" });
    const second = createContent({ id: asContentId(32), rapid_id: asContentId(32), text_value: "Second row" });
    const third = createContent({ id: asContentId(33), rapid_id: asContentId(33), text_value: "Third row" });

    const Harness: React.FC = () => {
      const [selectedId, setSelectedId] = React.useState<number | null>(null);
      return (
        <>
          <div data-testid="selected-id">{selectedId ?? "none"}</div>
          <SearchResultsList
            results={[first, second, third]}
            // @ts-expect-error strictNullChecks — branded type mismatch in test
            selectedContentId={selectedId}
            height={320}
            showContentItemTooltip={true}
            aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
            onSelectResult={(content) => setSelectedId(content.id)}
          />
        </>
      );
    };

    render(<Harness />);
    expect(screen.getByTestId("selected-id")).toHaveTextContent("none");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(screen.getByTestId("selected-id")).toHaveTextContent("31");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(screen.getByTestId("selected-id")).toHaveTextContent("32");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(screen.getByTestId("selected-id")).toHaveTextContent("33");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(screen.getByTestId("selected-id")).toHaveTextContent("31");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    });
    expect(screen.getByTestId("selected-id")).toHaveTextContent("33");
  });

  it("supports Home and End navigation in search results and collapses multi-selection", () => {
    const first = createContent({ id: asContentId(34), rapid_id: asContentId(34), text_value: "First row" });
    const second = createContent({ id: asContentId(35), rapid_id: asContentId(35), text_value: "Second row" });
    const third = createContent({ id: asContentId(36), rapid_id: asContentId(36), text_value: "Third row" });
    const results = [first, second, third];

    const handleSelectResult = (content: Content, options?: { ctrlKey?: boolean }) => {
      if (options?.ctrlKey) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        return;
      }

      selectSingleContentInStores(content.id, "search-results");
    };

    const Harness: React.FC = () => {
      const selectedId = useContentDataStore((state) => state.selectedContentId);

      return (
        <>
          <div data-testid="selected-id">{selectedId ?? "none"}</div>
          <SearchResultsList
            results={results}
            selectedContentId={selectedId}
            height={320}
            showContentItemTooltip={true}
            aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
            onSelectResult={handleSelectResult}
          />
        </>
      );
    };

    render(<Harness />);

    act(() => {
      toggleCtrlSelectedContentInStores(asContentId(34), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(35), "search-results");
      useContentDataStore.getState().setSelectedContentId(asContentId(35));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
    });

    expect(screen.getByTestId("selected-id")).toHaveTextContent("34");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([34]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");

    act(() => {
      toggleCtrlSelectedContentInStores(asContentId(35), "search-results");
      useContentDataStore.getState().setSelectedContentId(asContentId(35));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    });

    expect(screen.getByTestId("selected-id")).toHaveTextContent("36");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([36]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
  });

  it("supports PageUp and PageDown jump navigation in search results with boundary clamp", () => {
    const results = Array.from({ length: 15 }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 101, rapid_id: index + 101, text_value: `Result ${index + 1}` }),
    );

    const handleSelectResult = (content: Content, options?: { ctrlKey?: boolean }) => {
      if (options?.ctrlKey) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        return;
      }

      selectSingleContentInStores(content.id, "search-results");
    };

    const Harness: React.FC = () => {
      const selectedId = useContentDataStore((state) => state.selectedContentId);

      return (
        <>
          <div data-testid="selected-id">{selectedId ?? "none"}</div>
          <SearchResultsList
            results={results}
            selectedContentId={selectedId}
            height={320}
            showContentItemTooltip={true}
            aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
            onSelectResult={handleSelectResult}
          />
        </>
      );
    };

    render(<Harness />);
    expect(screen.getByTestId("selected-id")).toHaveTextContent("none");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    });

    expect(screen.getByTestId("selected-id")).toHaveTextContent("110");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([110]);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    });

    expect(screen.getByTestId("selected-id")).toHaveTextContent("115");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([115]);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
    });

    expect(screen.getByTestId("selected-id")).toHaveTextContent("105");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([105]);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
    });

    expect(screen.getByTestId("selected-id")).toHaveTextContent("101");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([101]);
  });

  it("collapses search multi-selection to a single active item on PageDown navigation", () => {
    const results = Array.from({ length: 15 }, (_, index) =>
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      createContent({ id: index + 201, rapid_id: index + 201, text_value: `Result ${index + 1}` }),
    );

    const handleSelectResult = (content: Content, options?: { ctrlKey?: boolean }) => {
      if (options?.ctrlKey) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        return;
      }

      selectSingleContentInStores(content.id, "search-results");
    };

    const Harness: React.FC = () => {
      const selectedId = useContentDataStore((state) => state.selectedContentId);

      return (
        <>
          <div data-testid="selected-id">{selectedId ?? "none"}</div>
          <SearchResultsList
            results={results}
            selectedContentId={selectedId}
            height={320}
            showContentItemTooltip={true}
            aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
            onSelectResult={handleSelectResult}
          />
        </>
      );
    };

    act(() => {
      toggleCtrlSelectedContentInStores(asContentId(202), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(203), "search-results");
      useContentDataStore.getState().setSelectedContentId(asContentId(203));
    });

    render(<Harness />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
    });

    expect(screen.getByTestId("selected-id")).toHaveTextContent("213");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([213]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
  });

  it("triggers quick insert on middle-click for search result rows in normal mode", async () => {
    const content = createContent({
      id: asContentId(41),
      rapid_id: asContentId(41),
      content_type: "text",
      text_value: "Middle click insert row",
    });

    const { container } = render(
      <SearchResultsList
        results={[content]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const row = container.querySelector('[data-content-id="41"]');
    expect(row).not.toBeNull();

    fireEvent(row as HTMLElement, new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(executeContentInsert).toHaveBeenCalledWith(41, { content });
    });
  });

  it("does not trigger quick insert on middle-click when input mode is not normal", () => {
    useInputModeStore.setState({ inputMode: "locate" });
    const content = createContent({
      id: asContentId(42),
      rapid_id: asContentId(42),
      content_type: "text",
      text_value: "Non-normal mode row",
    });

    const { container } = render(
      <SearchResultsList
        results={[content]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const row = container.querySelector('[data-content-id="42"]');
    expect(row).not.toBeNull();
    fireEvent(row as HTMLElement, new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }));

    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("uses ordered insert when middle-clicking a selected row in a multi-selection", async () => {
    const first = createContent({ id: asContentId(71), rapid_id: asContentId(71), text_value: "First" });
    const second = createContent({ id: asContentId(72), rapid_id: asContentId(72), text_value: "Second" });

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(71), "search-results");
      useSelectionStore.getState().toggleWithCtrl(asContentId(72), "search-results");
      useContentDataStore.setState({ selectedContentId: asContentId(72) });
    });

    const { container } = render(
      <SearchResultsList
        results={[first, second]}
        selectedContentId={asContentId(72)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const row = container.querySelector('[data-content-id="72"]');
    expect(row).not.toBeNull();

    fireEvent(row as HTMLElement, new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith([first, second]);
    });
    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("uses ordered insert when middle-clicking an earlier selected search result", async () => {
    const first = createContent({ id: asContentId(81), rapid_id: asContentId(81), text_value: "First" });
    const second = createContent({ id: asContentId(82), rapid_id: asContentId(82), text_value: "Second" });

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(81), "search-results");
      useSelectionStore.getState().toggleWithCtrl(asContentId(82), "search-results");
      useContentDataStore.setState({ selectedContentId: asContentId(82) });
    });

    const { container } = render(
      <SearchResultsList
        results={[first, second]}
        selectedContentId={asContentId(82)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const row = container.querySelector('[data-content-id="81"]');
    expect(row).not.toBeNull();

    fireEvent(row as HTMLElement, new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith([first, second]);
    });
    expect(executeContentInsert).not.toHaveBeenCalled();
  });

  it("uses media row height when search result has media preview", () => {
    const imageContent = createContent({
      id: asContentId(12),
      content_type: "file",
      file_path: "/tmp/screenshot.png",
      note_text: "Screenshot",
    });

    const { container } = render(
      <SearchResultsList
        results={[imageContent]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const row = container.querySelector('[data-content-id="12"]');
    expect(row).not.toBeNull();
    const rowWrapper = (row as HTMLElement).parentElement;
    expect(rowWrapper).not.toBeNull();
    expect((row as HTMLElement).className).toContain("h-full");
    expect((rowWrapper as HTMLElement).style.height).toBe(`${TEXT_ROW_HEIGHT * 2 + ROW_GAP}px`);
  });

  it("supports keyboard selection on focused search result rows with Space", () => {
    const onSelectResult = vi.fn();
    const content = createContent({
      id: asContentId(13),
      rapid_id: asContentId(77),
      content_type: "text",
      text_value: "Keyboard target",
    });

    const { container } = render(
      <SearchResultsList
        results={[content]}
        selectedContentId={null}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={onSelectResult}
      />,
    );

    const row = container.querySelector('[data-content-id="13"]');
    expect(row).not.toBeNull();
    (row as HTMLElement).focus();
    const spaceEvent = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    (row as HTMLElement).dispatchEvent(spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(true);
    expect(onSelectResult).toHaveBeenCalledWith(content, { ctrlKey: false, shiftKey: false });
  });

  it("keeps ordered search-result multi-selection intact when Enter is pressed on a selected row", async () => {
    const contents = [
      createContent({ id: asContentId(1), rapid_id: asContentId(1), text_value: "First result" }),
      createContent({ id: asContentId(2), rapid_id: asContentId(2), text_value: "Second result" }),
      createContent({ id: asContentId(3), rapid_id: asContentId(3), text_value: "Third result" }),
    ];

    act(() => {
      useContentDataStore.getState().setContents(contents);
      useContentDataStore.getState().setSelectedContentId(null);
      useSelectionStore.getState().clearSelection();
    });

    renderHook(() => useQuickInsertKeyHandler());

    const handleSelectResult = (content: Content, options?: { ctrlKey?: boolean }) => {
      act(() => {
        if (options?.ctrlKey) {
          toggleCtrlSelectedContentInStores(content.id, "search-results");
          return;
        }

        selectSingleContentInStores(content.id, "search-results");
      });
    };

    const SearchResultsHarness = () => {
      const selectedContentId = useContentDataStore((state) => state.selectedContentId);

      return (
        <SearchResultsList
          results={contents}
          selectedContentId={selectedContentId}
          height={320}
          showContentItemTooltip={true}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          onSelectResult={handleSelectResult}
        />
      );
    };

    const { container } = render(<SearchResultsHarness />);
    const firstRow = container.querySelector('[data-content-id="1"]');
    const secondRow = container.querySelector('[data-content-id="2"]');
    const thirdRow = container.querySelector('[data-content-id="3"]');

    expect(firstRow).not.toBeNull();
    expect(secondRow).not.toBeNull();
    expect(thirdRow).not.toBeNull();

    fireEvent.click(firstRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(secondRow as HTMLElement, { ctrlKey: true });
    fireEvent.click(thirdRow as HTMLElement, { ctrlKey: true });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2, 3]);

    (secondRow as HTMLElement).focus();
    const enterEvent = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    (secondRow as HTMLElement).dispatchEvent(enterEvent);

    await waitFor(() => {
      expect(executeOrderedContentInsert).toHaveBeenCalledWith(contents);
    });

    expect(executeContentInsert).not.toHaveBeenCalled();
    expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2, 3]);
  });

  it("pressing Delete in search results opens batch delete for the ordered selection", () => {
    const contents = [
      createContent({ id: asContentId(71), rapid_id: asContentId(71), text_value: "First" }),
      createContent({ id: asContentId(72), rapid_id: asContentId(72), text_value: "Second" }),
      createContent({ id: asContentId(73), rapid_id: asContentId(73), text_value: "Third" }),
    ];

    act(() => {
      useContentDataStore.getState().setContents(contents);
      selectSingleContentInStores(asContentId(71), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(72), "search-results");
      toggleCtrlSelectedContentInStores(asContentId(73), "search-results");
    });

    render(
      <SearchResultsList
        results={contents}
        selectedContentId={asContentId(73)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    });

    const modalState = useModalStore.getState();
    expect(modalState.isModalOpen("deleteContent")).toBe(true);
    expect(modalState.getModalParams("deleteContent")?.contentId).toBe(73);
    expect(modalState.getModalParams("deleteContent")?.contentIds).toEqual([71, 72, 73]);
  });

  it("auto-scrolls selected search result into view when selection changes", () => {
    const first = createContent({ id: asContentId(51), rapid_id: asContentId(51), text_value: "Scroll first" });
    const second = createContent({ id: asContentId(52), rapid_id: asContentId(52), text_value: "Scroll second" });

    const { container, rerender } = render(
      <SearchResultsList
        results={[first, second]}
        selectedContentId={null}
        height={120}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const selectedRow = container.querySelector('[data-content-id="52"]') as HTMLElement | null;
    expect(selectedRow).not.toBeNull();
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(selectedRow as HTMLElement, "scrollIntoView", {
      value: scrollIntoViewMock,
      configurable: true,
    });

    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    rerender(
      <SearchResultsList
        results={[first, second]}
        selectedContentId={asContentId(52)}
        height={120}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("clears selected content when clicking blank area in search results", () => {
    const content = createContent({ id: asContentId(61), rapid_id: asContentId(61), text_value: "Selected row" });

    act(() => {
      useContentDataStore.setState({ selectedContentId: asContentId(61) });
    });

    const { container } = render(
      <SearchResultsList
        results={[content]}
        selectedContentId={asContentId(61)}
        height={320}
        showContentItemTooltip={true}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        onSelectResult={vi.fn()}
      />,
    );

    const scrollContainer = container.querySelector(".overflow-y-auto");
    expect(scrollContainer).not.toBeNull();

    fireEvent.mouseDown(scrollContainer as HTMLElement);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });
});
