import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { CreateContentModal } from "../components/modals/CreateContentModal";

const mocked = vi.hoisted(() => {
  const closeCreateContentModal = vi.fn();
  const setLastAddedContentId = vi.fn();
  const setContentStoreContents = vi.fn();

  const modalState = { isCreateContentModalOpen: true, closeCreateContentModal };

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
    closeCreateContentModal,
    setLastAddedContentId,
    modalState,
    libraryState,
    contentDataStoreState,
    contentUiStoreState,
    useContentDataStore,
    useContentUiStore,
    useLibraryStore,
  };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => false }));

vi.mock("../store/selectedContentSync", () => ({ setSelectedContentIdInStores: vi.fn() }));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mocked.modalState),
  useContentDataStore: mocked.useContentDataStore,
  useContentUiStore: mocked.useContentUiStore,
  useLibraryStore: mocked.useLibraryStore,
}));

describe("CreateContentModal shortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.modalState.isCreateContentModalOpen = true;
    mocked.libraryState.selectedLibraryId = 1;
    mocked.contentDataStoreState.contents = [];
  });

  it("submits with Ctrl+Enter when Create is enabled", async () => {
    render(<CreateContentModal />);

    fireEvent.change(screen.getByPlaceholderText("Enter text content..."), {
      target: { value: "New shortcut content" },
    });

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Create Content" }), { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(mocked.closeCreateContentModal).toHaveBeenCalledTimes(1);
    });
    expect(mocked.setLastAddedContentId).toHaveBeenCalledTimes(1);
  });
});
