import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { DeleteContentModal } from "../components/modals/DeleteContentModal";
import type { Content } from "../types";

const closeDeleteContentModal = vi.fn();
const removeContent = vi.fn();
const deleteAppContent = vi.fn();

const mockModalState = {
  isDeleteContentModalOpen: true,
  closeDeleteContentModal,
  deletingContentId: 1,
};

const mockContentState: { contents: Content[]; removeContent: typeof removeContent } = {
  contents: [],
  removeContent,
};

const mockAppState: { deleteContent: typeof deleteAppContent } = {
  deleteContent: deleteAppContent,
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../hooks/useGlobalKeydown", () => ({
  useGlobalKeydown: vi.fn(),
  stopGlobalKeydownDispatch: vi.fn(),
}));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mockModalState),
  useContentStore: vi.fn((selector?: (state: typeof mockContentState) => unknown) =>
    selector ? selector(mockContentState) : mockContentState
  ),
  useAppStore: vi.fn((selector?: (state: typeof mockAppState) => unknown) =>
    selector ? selector(mockAppState) : mockAppState
  ),
}));

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  display_id: overrides.display_id ?? 10,
  library_id: overrides.library_id ?? 1,
  content_type: overrides.content_type ?? "text",
  text_value: overrides.text_value ?? "Delete me",
  image_path: overrides.image_path ?? null,
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? Date.now(),
  updated_at: overrides.updated_at ?? Date.now(),
});

describe("DeleteContentModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockModalState.isDeleteContentModalOpen = true;
    mockModalState.deletingContentId = 1;
    mockContentState.contents = [createContent()];
    vi.mocked(invoke).mockResolvedValue(undefined);
  });

  it("renders destructive style content aligned with delete modal pattern", () => {
    render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm Delete" })).toBeInTheDocument();
    expect(
      screen.getByText("You are about to delete this content. This action cannot be undone!")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Warning: This content will be permanently lost after deletion.")
    ).toBeInTheDocument();
    expect(screen.getByText((content) => content.startsWith("ID:"))).toBeInTheDocument();
  });

  it("deletes content when confirm button is clicked", async () => {
    render(<DeleteContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Confirm Delete" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_content", { id: 1 });
    });
    expect(removeContent).toHaveBeenCalledWith(1);
    expect(deleteAppContent).toHaveBeenCalledWith(1);
    expect(closeDeleteContentModal).toHaveBeenCalledTimes(1);
  });

  it("deletes content when pressing Ctrl+Enter", async () => {
    render(<DeleteContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete Content" }), {
      key: "Enter",
      ctrlKey: true,
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_content", { id: 1 });
    });
    expect(removeContent).toHaveBeenCalledWith(1);
    expect(deleteAppContent).toHaveBeenCalledWith(1);
    expect(closeDeleteContentModal).toHaveBeenCalledTimes(1);
  });

  it("does not delete content when pressing Enter without modifiers", async () => {
    render(<DeleteContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete Content" }), {
      key: "Enter",
    });

    await waitFor(() => {
      expect(invoke).not.toHaveBeenCalled();
    });
    expect(removeContent).not.toHaveBeenCalled();
    expect(deleteAppContent).not.toHaveBeenCalled();
    expect(closeDeleteContentModal).not.toHaveBeenCalled();
  });

  it("returns null when target content is missing", () => {
    mockContentState.contents = [];

    render(<DeleteContentModal />);

    expect(screen.queryByText("Delete Content")).not.toBeInTheDocument();
  });
});
