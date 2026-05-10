import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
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
  deletingContentIds: [1],
};

const setContents = vi.fn();

const mockContentState: {
  contents: Content[];
  removeContent: typeof removeContent;
  setContents: typeof setContents;
} = {
  contents: [],
  removeContent,
  setContents,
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
    selector ? selector(mockContentState) : mockContentState,
  ),
}));

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  rapid_id: overrides.rapid_id ?? 10,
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
    mockModalState.deletingContentIds = [1];
    mockContentState.contents = [createContent()];
    vi.mocked(invoke).mockResolvedValue(undefined);
  });

  it("renders destructive style content aligned with delete modal pattern", () => {
    render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(
      screen.getByText("You are about to delete this content item. This action cannot be undone!"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Warning: This content will be permanently lost after deletion."),
    ).toBeInTheDocument();
    expect(screen.getByText("Rapid ID: 10")).toBeInTheDocument();
  });

  it("deletes content when confirm button is clicked", async () => {
    render(<DeleteContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_content", { id: 1 });
    });
    expect(setContents).toHaveBeenCalledWith([]);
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
    expect(setContents).toHaveBeenCalledWith([]);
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
    expect(setContents).not.toHaveBeenCalled();
    expect(closeDeleteContentModal).not.toHaveBeenCalled();
  });

  it("renders bulk delete preview and deletes all selected contents in order", async () => {
    mockModalState.deletingContentId = 2;
    mockModalState.deletingContentIds = [2, 1];
    mockContentState.contents = [
      createContent({ id: 1, rapid_id: 11, text_value: "First" }),
      createContent({ id: 2, rapid_id: 22, text_value: "Second" }),
      createContent({ id: 3, rapid_id: 33, text_value: "Third" }),
    ];

    render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content Items")).toBeInTheDocument();
    expect(
      screen.getByText(
        "You are about to delete these content items. This action cannot be undone!",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("2 selected items")).toBeInTheDocument();
    expect(screen.getByText("Rapid IDs: 22, 11")).toBeInTheDocument();
    expect(
      screen.getByText("Warning: These content items will be permanently lost after deletion."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenNthCalledWith(1, "delete_content", { id: 2 });
      expect(invoke).toHaveBeenNthCalledWith(2, "delete_content", { id: 1 });
    });
    expect(setContents).toHaveBeenCalledWith([mockContentState.contents[2]]);
  });

  it("returns null when target content is missing", () => {
    mockContentState.contents = [];

    render(<DeleteContentModal />);

    expect(screen.queryByText("Delete Content")).not.toBeInTheDocument();
  });
});
