import {asContentId, asLibraryId, Content} from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeModal = vi.fn();
const updateContent = vi.fn();

const mockTextContent = createContent({ id: asContentId(7), text_value: "hello", position: 7 });

const modalStoreState = {
  openModals: new Map([["editContent", { isOpen: true, params: { contentId: 7 } }]]),
  isModalOpen: (id: string) => id === "editContent",
  getModalParams: (id: string) => (id === "editContent" ? { contentId: 7 } : undefined),
  closeModal,
  openModal: vi.fn(),
  isAnyModalOpen: () => true,
  updateModalParams: vi.fn(),
  closeAllModals: vi.fn(),
  registerExternalDialog: vi.fn(),
  unregisterExternalDialog: vi.fn(),
  externalDialogOpenCount: 0,
};

const contentStoreState = { contents: [mockTextContent], updateContent };

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: typeof modalStoreState) => unknown) =>
    selector ? selector(modalStoreState) : modalStoreState,
  ),
  useContentDataStore: vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
    selector ? selector(contentStoreState) : contentStoreState,
  ),
  useNotificationStore: vi.fn((selector?: (state: any) => unknown) =>
    selector ? selector({ enqueue: vi.fn() }) : { enqueue: vi.fn() },
  ),
}));

describe("EditContentModal shortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contentStoreState.contents = [{ ...mockTextContent }];

    vi.mocked(invoke).mockResolvedValue({ ...mockTextContent, text_value: "updated", updated_at: 2 });
  });

  it("saves with Ctrl+Enter when Save is enabled", async () => {
    render(<EditContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Edit Content" }), { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
    });
    expect(closeModal).toHaveBeenCalledWith("editContent");
  });
});
