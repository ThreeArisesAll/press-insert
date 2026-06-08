import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeModal = vi.fn();
const updateContent = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

const baseContent = createContent({ id: asContentId(7), text_value: "hello", position: 7, tags: ["old"] });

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

const contentStoreState = { contents: [baseContent], updateContent };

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

vi.mock("../store/useLicenseStore", () => ({ useIsPro: vi.fn(() => true) }));

describe("EditContentModal tags fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
      expect(closeModal).toHaveBeenCalledWith("editContent");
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
