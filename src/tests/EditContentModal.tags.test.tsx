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
  id: 7,
  rapid_id: 7,
  library_id: 1,
  content_type: "text",
  text_value: "hello",
  image_path: null,
  video_path: null,
  audio_path: null,
  note_text: null,
  note_image_path: null,
  tags: ["old"],
  is_starred: false,
  position: 7,
  created_at: 1,
  updated_at: 1,
};

const modalState = {
  isEditContentModalOpen: true,
  closeEditContentModal,
  editingContentId: 7,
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
  isTauriEnvironment: () => true,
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

describe("EditContentModal tags fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modalState.isEditContentModalOpen = true;
    modalState.editingContentId = 7;
    contentStoreState.contents = [{ ...baseContent }];

    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "update_content") {
        return {
          ...baseContent,
          text_value: "hello updated",
          updated_at: 2,
        };
      }
      if (command === "set_content_tags") {
        throw new Error("set tags failed");
      }
      return null;
    });
  });

  it("keeps edit flow successful when set_content_tags fails", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<EditContentModal />);

    fireEvent.change(screen.getByPlaceholderText("e.g. work, invoice, urgent"), {
      target: { value: "new-tag" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(closeEditContentModal).toHaveBeenCalledTimes(1);
    });

    expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
    expect(invoke).toHaveBeenCalledWith("set_content_tags", expect.any(Object));
    expect(updateContent).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        text_value: "hello updated",
        tags: ["old"],
      })
    );
    expect(updateAppContent).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        text_value: "hello updated",
        tags: ["old"],
      })
    );
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("clears tags input when Remove is clicked", () => {
    render(<EditContentModal />);

    const tagsInput = screen.getByPlaceholderText("e.g. work, invoice, urgent");
    expect(tagsInput).toHaveValue("old");
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /remove/i }));

    expect(tagsInput).toHaveValue("");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });
});
