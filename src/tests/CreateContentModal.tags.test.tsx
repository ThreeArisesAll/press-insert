import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { CreateContentModal } from "../components/modals/CreateContentModal";

const mocked = vi.hoisted(() => {
  const closeCreateContentModal = vi.fn();
  const setLastAddedContentId = vi.fn();
  const setContentStoreContents = vi.fn();
  const setAppStoreContents = vi.fn();

  const modalState = { isCreateContentModalOpen: true, closeCreateContentModal };

  const libraryState = { selectedLibraryId: 1 };

  const contentDataStoreState = { contents: [] as unknown[], setContents: setContentStoreContents };
  const contentUiStoreState = { setLastAddedContentId };

  const appStoreState = { contents: [] as unknown[], setContents: setAppStoreContents };

  const useContentDataStore = Object.assign(
    vi.fn((selector?: (state: typeof contentDataStoreState) => unknown) =>
      selector ? selector(contentDataStoreState) : contentDataStoreState,
    ),
    { getState: () => contentDataStoreState },
  );
  const useContentUiStore = vi.fn((selector?: (state: typeof contentUiStoreState) => unknown) =>
    selector ? selector(contentUiStoreState) : contentUiStoreState,
  );
  const useAppStore = Object.assign(
    vi.fn((selector?: (state: typeof appStoreState) => unknown) =>
      selector ? selector(appStoreState) : appStoreState,
    ),
    { getState: () => appStoreState },
  );

  const useLibraryStore = Object.assign(
    vi.fn((selector?: (state: typeof libraryState) => unknown) => (selector ? selector(libraryState) : libraryState)),
    { getState: () => libraryState, subscribe: vi.fn() },
  );

  return {
    closeCreateContentModal,
    setLastAddedContentId,
    modalState,
    libraryState,
    contentDataStoreState,
    contentUiStoreState,
    appStoreState,
    useContentDataStore,
    useContentUiStore,
    useLibraryStore,
    useAppStore,
  };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => true }));

vi.mock("../store/selectedContentSync", () => ({ setSelectedContentIdInStores: vi.fn() }));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mocked.modalState),
  useContentDataStore: mocked.useContentDataStore,
  useContentUiStore: mocked.useContentUiStore,
  useAppStore: mocked.useAppStore,
  useLibraryStore: mocked.useLibraryStore,
}));

describe("CreateContentModal tags fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.modalState.isCreateContentModalOpen = true;
    mocked.libraryState.selectedLibraryId = 1;
    mocked.contentDataStoreState.contents = [];
    mocked.appStoreState.contents = [];
  });

  it("keeps create flow successful when set_content_tags fails", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      const createdContent = {
        id: 11,
        rapid_id: 11,
        library_id: 1,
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
      expect(mocked.closeCreateContentModal).toHaveBeenCalledTimes(1);
    });
    expect(mocked.setLastAddedContentId).toHaveBeenCalledWith(11);
    expect(invoke).toHaveBeenCalledWith("create_content", expect.any(Object));
    expect(invoke).toHaveBeenCalledWith("set_content_tags", expect.any(Object));
    expect(invoke).toHaveBeenCalledWith("get_contents", { libraryId: 1 });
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
