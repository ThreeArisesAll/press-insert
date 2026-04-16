import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { EditContentModal } from "../components/modals/EditContentModal";
import type { Content } from "../types";

const closeEditContentModal = vi.fn();
const updateContent = vi.fn();
const updateAppContent = vi.fn();

const baseContent: Content = {
  id: 9,
  display_id: 9,
  library_id: 1,
  content_type: "text",
  text_value: "initial text",
  image_path: null,
  video_path: null,
  audio_path: null,
  note_text: null,
  note_image_path: null,
  tags: ["old"],
  is_starred: false,
  position: 9,
  created_at: 1,
  updated_at: 1,
};

const modalState = {
  isEditContentModalOpen: true,
  closeEditContentModal,
  editingContentId: 9,
};

const contentStoreState = {
  contents: [baseContent],
  updateContent,
};

const appStoreState = {
  updateContent: updateAppContent,
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

vi.mock("../utils/tauriEnvironment", () => ({
  isTauriEnvironment: () => false,
}));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => modalState),
  useContentStore: vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
    selector ? selector(contentStoreState) : contentStoreState
  ),
  useAppStore: vi.fn((selector?: (state: typeof appStoreState) => unknown) =>
    selector ? selector(appStoreState) : appStoreState
  ),
}));

describe("EditContentModal browser fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modalState.isEditContentModalOpen = true;
    modalState.editingContentId = 9;
    contentStoreState.contents = [{ ...baseContent }];
  });

  it("updates content and tags without invoking tauri commands", async () => {
    render(<EditContentModal />);

    fireEvent.change(screen.getByPlaceholderText("Enter text content..."), {
      target: { value: "updated in browser mode" },
    });
    fireEvent.change(screen.getByPlaceholderText("e.g. work, invoice, urgent"), {
      target: { value: "new-tag, #urgent" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(closeEditContentModal).toHaveBeenCalledTimes(1);
    });

    expect(invoke).not.toHaveBeenCalled();
    expect(updateContent).toHaveBeenCalledWith(
      9,
      expect.objectContaining({
        text_value: "updated in browser mode",
        tags: ["new-tag", "urgent"],
      })
    );
    expect(updateAppContent).toHaveBeenCalledWith(
      9,
      expect.objectContaining({
        text_value: "updated in browser mode",
        tags: ["new-tag", "urgent"],
      })
    );
  });
});
