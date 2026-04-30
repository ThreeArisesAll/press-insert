import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { EditContentModal } from "../components/modals/EditContentModal";
import type { Content } from "../types";

const closeEditContentModal = vi.fn();
const updateContent = vi.fn();
const updateAppContent = vi.fn();

const baseContent: Content = {
  id: 9,
  rapid_id: 9,
  library_id: 1,
  content_type: "text",
  text_value: "initial text",
  image_path: null,
  video_path: null,
  audio_path: null,
  note_text: null,
  note_image_path: null,
  tags: [],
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
  contents: [{ ...baseContent }],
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

describe("EditContentModal autofocus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modalState.isEditContentModalOpen = true;
    modalState.editingContentId = 9;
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

    const input = screen.getByPlaceholderText("Enter text note...") as HTMLInputElement;
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(input.value.length);
    expect(input.selectionEnd).toBe(input.value.length);
  });
});
