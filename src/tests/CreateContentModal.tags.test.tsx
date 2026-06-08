import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { CreateContentModal } from "../components/modals/CreateContentModal";

const mocked = vi.hoisted(() => {
  const closeModal = vi.fn();
  const setLastAddedContentId = vi.fn();
  const setContentStoreContents = vi.fn();

  const modalStoreState = {
    openModals: new Map([["createContent", { isOpen: true }]]),
    isModalOpen: (id: string) => id === "createContent",
    getModalParams: (id: string) => undefined,
    closeModal,
    openModal: vi.fn(),
    isAnyModalOpen: () => true,
    updateModalParams: vi.fn(),
    closeAllModals: vi.fn(),
    registerExternalDialog: vi.fn(),
    unregisterExternalDialog: vi.fn(),
    externalDialogOpenCount: 0,
  };

  const libraryState = { selectedLibraryId: 1 as any };

  const contentDataStoreState = { contents: [] as unknown[], setContents: setContentStoreContents };
  const contentUiStoreState = { setLastAddedContentId };

  const useContentDataStore = Object.assign(
    vi.fn((selector?: (state: typeof contentDataStoreState) => unknown) =>
      selector ? selector(contentDataStoreState) : contentDataStoreState,
    ),
    { getState: () => contentDataStoreState },
  );
  const useContentUiStore = vi.fn((selector?: (state: typeof contentUiStoreState) => unknown) =>
    selector ? selector(contentUiStoreState) : contentUiStoreState,
  );

  const useLibraryStore = Object.assign(
    vi.fn((selector?: (state: typeof libraryState) => unknown) => (selector ? selector(libraryState) : libraryState)),
    { getState: () => libraryState, subscribe: vi.fn() },
  );

  return {
    closeModal,
    setLastAddedContentId,
    modalStoreState,
    libraryState,
    contentDataStoreState,
    contentUiStoreState,
    useContentDataStore,
    useContentUiStore,
    useLibraryStore,
  };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => true }));

vi.mock("../utils/contentTypeRegistry", () => {
  const registry = {
    get: (type: string) => ({ labelKey: `createContent.tab${type.charAt(0).toUpperCase()}${type.slice(1)}`, showInCreateModal: true }),
    getAll: () => [
      { type: "text", labelKey: "createContent.tabText", showInCreateModal: true },
      { type: "image", labelKey: "createContent.tabImage", showInCreateModal: true },
      { type: "video", labelKey: "createContent.tabVideo", showInCreateModal: true },
      { type: "audio", labelKey: "createContent.tabAudio", showInCreateModal: true },
      { type: "url", labelKey: "createContent.tabUrl", showInCreateModal: true },
    ],
  };
  return { __esModule: true, contentTypeRegistry: registry };
});

vi.mock("../store/selectedContentSync", () => ({ setSelectedContentIdInStores: vi.fn() }));

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: any) => unknown) =>
    selector ? selector(mocked.modalStoreState) : mocked.modalStoreState,
  ),
  useContentDataStore: mocked.useContentDataStore,
  useContentUiStore: mocked.useContentUiStore,
  useLibraryStore: mocked.useLibraryStore,
}));

describe("CreateContentModal tags fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.libraryState.selectedLibraryId = 1;
    mocked.contentDataStoreState.contents = [];
  });

  it("keeps create flow successful when set_content_tags fails", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      const createdContent = {
        id: asContentId(11),
        rapid_id: asContentId(11),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Created with tags",
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: null,
        tags: [],
        is_starred: false,
        position: 0,
        created_at: 1,
        updated_at: 1,
      };

      if (command === "create_content") {
        return createdContent;
      }
      if (command === "set_content_tags") {
        throw new Error("set tags failed");
      }
      if (command === "get_contents") {
        return [createdContent];
      }
      return null;
    });

    render(<CreateContentModal />);

    fireEvent.change(screen.getByPlaceholderText("Enter text content..."), { target: { value: "Created with tags" } });
    fireEvent.change(screen.getByPlaceholderText("Add tags, e.g.: ai, work, urgent..."), { target: { value: "work" } });

    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(mocked.closeModal).toHaveBeenCalledWith("createContent");
    });
    expect(mocked.setLastAddedContentId).toHaveBeenCalledWith(11);
    expect(invoke).toHaveBeenCalledWith("create_content", expect.any(Object));
    expect(invoke).toHaveBeenCalledWith("set_content_tags", expect.any(Object));
    expect(invoke).toHaveBeenCalledWith("get_contents", { libraryId: asLibraryId(1) });
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("clears tags input when Remove is clicked", () => {
    render(<CreateContentModal />);

    const tagsInput = screen.getByPlaceholderText("Add tags, e.g.: ai, work, urgent...");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();

    fireEvent.change(tagsInput, { target: { value: "work, urgent" } });

    fireEvent.click(screen.getByRole("button", { name: /remove/i }));

    expect(tagsInput).toHaveValue("");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });
});
