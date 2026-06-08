import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeModal = vi.fn();
const updateContent = vi.fn();

const baseContent = createContent({ id: asContentId(9), text_value: "initial text", position: 9, tags: ["old"] });

const modalStoreState = {
  openModals: new Map([["editContent", { isOpen: true, params: { contentId: 9 } }]]),
  isModalOpen: (id: string) => id === "editContent",
  getModalParams: (id: string) => (id === "editContent" ? { contentId: 9 } : undefined),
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

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => false }));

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

describe("EditContentModal browser fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contentStoreState.contents = [{ ...baseContent }];
  });

  it("updates content and tags without invoking tauri commands", async () => {
    render(<EditContentModal />);

    fireEvent.change(screen.getByPlaceholderText("Enter text content..."), {
      target: { value: "updated in browser mode" },
    });
    fireEvent.change(screen.getByPlaceholderText("Add tags, e.g.: ai, work, urgent..."), {
      target: { value: "new-tag, #urgent" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(closeModal).toHaveBeenCalledWith("editContent");
    });

    expect(invoke).not.toHaveBeenCalled();
    expect(updateContent).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ text_value: "updated in browser mode", tags: ["new-tag", "urgent"] }),
    );
  });
});
