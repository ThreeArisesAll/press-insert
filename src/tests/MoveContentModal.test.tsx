import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MoveContentModal } from "../components/modals/MoveContentModal";
import type { Content, Library } from "../types";

const closeMoveContentModal = vi.fn();

const mockModalState = {
  isMoveContentModalOpen: true,
  closeMoveContentModal,
  movingContentId: 1,
};

const mockContentState: { contents: Content[] } = {
  contents: [],
};

const mockAppState: { libraries: Library[] } = {
  libraries: [],
};

const mockLibraryState: { libraries: Library[] } = {
  libraries: [],
};

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mockModalState),
  useContentStore: vi.fn((selector?: (state: typeof mockContentState) => unknown) => {
    return selector ? selector(mockContentState) : mockContentState;
  }),
  useAppStore: vi.fn((selector?: (state: typeof mockAppState) => unknown) => {
    return selector ? selector(mockAppState) : mockAppState;
  }),
  useLibraryStore: vi.fn((selector?: (state: typeof mockLibraryState) => unknown) => {
    return selector ? selector(mockLibraryState) : mockLibraryState;
  }),
}));

const createLibrary = (id: number, name: string): Library => ({
  id,
  name,
  library_type: id === 0 ? "clipboard" : "custom",
  position: id,
  created_at: Date.now(),
  updated_at: Date.now(),
});

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  rapid_id: overrides.rapid_id ?? 10,
  library_id: overrides.library_id ?? 1,
  content_type: overrides.content_type ?? "text",
  text_value: overrides.text_value ?? "Move me",
  image_path: overrides.image_path ?? null,
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? Date.now(),
  updated_at: overrides.updated_at ?? Date.now(),
});

describe("MoveContentModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockModalState.isMoveContentModalOpen = true;
    mockModalState.movingContentId = 1;
    mockContentState.contents = [
      createContent({ id: 1, library_id: 1, text_value: "Text to move" }),
    ];
    mockAppState.libraries = [createLibrary(1, "Library A"), createLibrary(2, "Library B")];
    mockLibraryState.libraries = [];
  });

  it("moves content to selected library", async () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockAppState.libraries = [
      createLibrary(1, "Library A"),
      createLibrary(2, "Library B"),
      createLibrary(3, "Library C"),
    ];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    const targetLibraryGroup = screen.getByRole("radiogroup", { name: "Target library" });
    expect(targetLibraryGroup).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Library B" })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: "Library C" }));

    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(onMoveContent).toHaveBeenCalledWith(1, 1, 3);
    });
    expect(closeMoveContentModal).toHaveBeenCalledTimes(1);
  });

  it("moves content with Ctrl+Enter", async () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Move Content" }), {
      key: "Enter",
      ctrlKey: true,
    });

    await waitFor(() => {
      expect(onMoveContent).toHaveBeenCalledWith(1, 1, 2);
    });
    expect(closeMoveContentModal).toHaveBeenCalledTimes(1);
  });

  it("shows unavailable state when no other library exists", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockAppState.libraries = [createLibrary(1, "Only Library")];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    expect(screen.getByText("No other library available")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
  });

  it("shows error message when move fails", async () => {
    const onMoveContent = vi.fn().mockRejectedValue(new Error("Move failed"));

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(await screen.findByText("Move failed")).toBeInTheDocument();
    expect(closeMoveContentModal).not.toHaveBeenCalled();
  });
});
