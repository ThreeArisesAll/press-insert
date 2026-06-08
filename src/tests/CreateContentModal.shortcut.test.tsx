import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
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

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => false }));

vi.mock("../store/selectedContentSync", () => ({ setSelectedContentIdInStores: vi.fn() }));

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: any) => unknown) =>
    selector ? selector(mocked.modalStoreState) : mocked.modalStoreState,
  ),
  useContentDataStore: mocked.useContentDataStore,
  useContentUiStore: mocked.useContentUiStore,
  useLibraryStore: mocked.useLibraryStore,
}));

describe("CreateContentModal shortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
      expect(mocked.closeModal).toHaveBeenCalledWith("createContent");
    });
    expect(mocked.setLastAddedContentId).toHaveBeenCalledTimes(1);
  });
});
