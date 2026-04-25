import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CreateContentModal } from "../components/modals/CreateContentModal";

const mocked = vi.hoisted(() => {
  const closeCreateContentModal = vi.fn();
  const setLastAddedContentId = vi.fn();
  const setContentStoreContents = vi.fn();
  const setAppStoreContents = vi.fn();

  const modalState = {
    isCreateContentModalOpen: true,
    closeCreateContentModal,
  };

  const libraryState = {
    selectedLibraryId: 1,
  };

  const contentStoreState = {
    contents: [] as unknown[],
    setLastAddedContentId,
    setContents: setContentStoreContents,
  };

  const appStoreState = {
    contents: [] as unknown[],
    setContents: setAppStoreContents,
  };

  const useContentStore = Object.assign(
    vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
      selector ? selector(contentStoreState) : contentStoreState
    ),
    { getState: () => contentStoreState }
  );
  const useAppStore = Object.assign(
    vi.fn((selector?: (state: typeof appStoreState) => unknown) =>
      selector ? selector(appStoreState) : appStoreState
    ),
    { getState: () => appStoreState }
  );

  return {
    closeCreateContentModal,
    setLastAddedContentId,
    modalState,
    libraryState,
    contentStoreState,
    appStoreState,
    useContentStore,
    useAppStore,
  };
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../utils/tauriEnvironment", () => ({
  isTauriEnvironment: () => false,
}));

vi.mock("../store/selectedContentSync", () => ({
  setSelectedContentIdInStores: vi.fn(),
}));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mocked.modalState),
  useLibraryStore: vi.fn((selector?: (state: typeof mocked.libraryState) => unknown) =>
    selector ? selector(mocked.libraryState) : mocked.libraryState
  ),
  useContentStore: mocked.useContentStore,
  useAppStore: mocked.useAppStore,
}));

describe("CreateContentModal shortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.modalState.isCreateContentModalOpen = true;
    mocked.libraryState.selectedLibraryId = 1;
    mocked.contentStoreState.contents = [];
    mocked.appStoreState.contents = [];
  });

  it("submits with Ctrl+Enter when Create is enabled", async () => {
    render(<CreateContentModal />);

    fireEvent.change(screen.getByPlaceholderText("Enter text content..."), {
      target: { value: "New shortcut content" },
    });

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Create Content" }), {
      key: "Enter",
      ctrlKey: true,
    });

    await waitFor(() => {
      expect(mocked.closeCreateContentModal).toHaveBeenCalledTimes(1);
    });
    expect(mocked.setLastAddedContentId).toHaveBeenCalledTimes(1);
  });
});
