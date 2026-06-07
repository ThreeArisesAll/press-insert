import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeEditContentModal = vi.fn();
const updateContent = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

const baseContent = createContent({ id: asContentId(7), text_value: "hello", position: 7, tags: ["old"] });

const modalState = { isEditContentModalOpen: true, closeEditContentModal, editingContentId: 7 };

const contentStoreState = { contents: [baseContent], updateContent };

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => modalState),
  useContentDataStore: vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
    selector ? selector(contentStoreState) : contentStoreState,
  ),
}));

vi.mock("../store/useLicenseStore", () => ({ useIsPro: vi.fn(() => true) }));

describe("EditContentModal tags fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modalState.isEditContentModalOpen = true;
    modalState.editingContentId = 7;
    contentStoreState.contents = [{ ...baseContent }];

    mockInvoke.mockImplementation(async (command: string) => {
      if (command === "update_content") {
        return { ...baseContent, text_value: "hello updated", updated_at: 2 };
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

    fireEvent.change(screen.getByPlaceholderText("Add tags, e.g.: ai, work, urgent..."), {
      target: { value: "new-tag" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(closeEditContentModal).toHaveBeenCalledTimes(1);
    });

    expect(mockInvoke).toHaveBeenCalledWith("update_content", expect.any(Object));
    expect(mockInvoke).toHaveBeenCalledWith("set_content_tags", expect.any(Object));
    expect(updateContent).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ text_value: "hello updated", tags: ["old"] }),
    );
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("clears tags input when Remove is clicked", () => {
    render(<EditContentModal />);

    const tagsInput = screen.getByPlaceholderText("Add tags, e.g.: ai, work, urgent...");
    expect(tagsInput).toHaveValue("old");
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /remove/i }));

    expect(tagsInput).toHaveValue("");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });
});
