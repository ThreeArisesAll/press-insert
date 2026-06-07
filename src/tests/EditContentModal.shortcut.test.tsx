import {asContentId, asLibraryId, Content} from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeEditContentModal = vi.fn();
const updateContent = vi.fn();

const mockTextContent = createContent({ id: asContentId(7), text_value: "hello", position: 7 });

const modalState = { isEditContentModalOpen: true, closeEditContentModal, editingContentId: 7 };

const contentStoreState = { contents: [mockTextContent], updateContent };

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => modalState),
  useContentDataStore: vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
    selector ? selector(contentStoreState) : contentStoreState,
  ),
}));

describe("EditContentModal shortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modalState.isEditContentModalOpen = true;
    modalState.editingContentId = 7;
    contentStoreState.contents = [{ ...mockTextContent }];

    vi.mocked(invoke).mockResolvedValue({ ...mockTextContent, text_value: "updated", updated_at: 2 });
  });

  it("saves with Ctrl+Enter when Save is enabled", async () => {
    render(<EditContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Edit Content" }), { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
    });
    expect(closeEditContentModal).toHaveBeenCalledTimes(1);
  });
});
