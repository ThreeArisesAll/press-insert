import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "./testUtils";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeModal = vi.fn();
const updateContent = vi.fn();

const baseContent = createContent({ id: asContentId(9), text_value: "initial text", position: 9 });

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

const contentStoreState = { contents: [{ ...baseContent }], updateContent };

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

describe("EditContentModal autofocus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contentStoreState.contents = [{ ...baseContent }];
  });

  it("autofocuses the text content field for text items", () => {
    render(<EditContentModal />);

    const textarea = screen.getByPlaceholderText("Enter text content...") as HTMLTextAreaElement;
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe(textarea.value.length);
    expect(textarea.selectionEnd).toBe(textarea.value.length);
  });

  it.each([
    ["image", "image_path"],
    ["video", "video_path"],
    ["audio", "audio_path"],
  ] as const)("autofocuses the text note field for %s items", (contentType, mediaPathKey) => {
    contentStoreState.contents = [
      {
        ...baseContent,
        content_type: contentType,
        text_value: null,
        note_text: `${contentType} note`,
        [mediaPathKey]: `${contentType}-file`,
      },
    ];

    render(<EditContentModal />);

    const input = screen.getByPlaceholderText("Add a note...") as HTMLInputElement;
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(input.value.length);
    expect(input.selectionEnd).toBe(input.value.length);
  });
});
