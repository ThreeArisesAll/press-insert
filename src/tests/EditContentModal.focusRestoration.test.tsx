import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { EditContentModal } from "../components/modals/EditContentModal";
import ModalTemplate from "../components/modals/common/ModalTemplate";
import { createContent } from "./helpers/contentFactory";

const { mockPlaySound, mockGetLastPlayedSoundPath } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

const closeModal = vi.fn();
const updateContent = vi.fn();

const baseContent = createContent({ id: asContentId(7), text_value: "hello", position: 7 });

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

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => true }));

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: typeof modalStoreState) => unknown) =>
    selector ? selector(modalStoreState) : modalStoreState,
  ),
  useContentDataStore: vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
    selector ? selector(contentStoreState) : contentStoreState,
  ),
  useNotificationStore: { getState: () => ({ enqueue: vi.fn() }) },
}));

vi.mock("../store/useLicenseStore", () => ({ useIsPro: vi.fn(() => true) }));

vi.mock("../api", () => ({ setContentTags: vi.fn(async () => ({ content: baseContent, truncated_tags: [] })) }));

describe("EditContentModal focus restoration after Enter/Escape", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contentStoreState.contents = [{ ...baseContent }];

    vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
      if (command === "update_content") {
        return { ...baseContent, updated_at: 2 };
      }
      if (command === "update_content_rapid_id") {
        const input = (args as { input: { id: number; rapid_id: number } }).input;
        return { ...baseContent, rapid_id: input.rapid_id, updated_at: 3 };
      }
      return null;
    });
  });

  describe("Rapid ID input — Enter then Ctrl+Enter", () => {
    it("restores focus to dialog after Enter on Rapid ID input, enabling Ctrl+Enter save", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      const dialog = screen.getByRole("dialog");

      fireEvent.change(rapidIdInput, { target: { value: "55" } });
      fireEvent.keyDown(rapidIdInput, { key: "Enter" });

      expect(rapidIdInput).not.toBe(document.activeElement);
      expect(dialog).toContain(document.activeElement as HTMLElement);

      fireEvent.keyDown(dialog, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("allows Ctrl+Enter save after Rapid ID Enter even when Rapid ID was changed", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      const dialog = screen.getByRole("dialog");

      fireEvent.change(rapidIdInput, { target: { value: "42" } });
      fireEvent.keyDown(rapidIdInput, { key: "Enter" });

      fireEvent.keyDown(dialog, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(7), rapid_id: asContentId(42) } });
      });
    });

    it("allows consecutive Enter then Ctrl+Enter on Rapid ID input", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      const dialog = screen.getByRole("dialog");

      fireEvent.change(rapidIdInput, { target: { value: "10" } });
      fireEvent.keyDown(rapidIdInput, { key: "Enter" });

      expect(rapidIdInput).not.toBe(document.activeElement);

      fireEvent.keyDown(dialog, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });
  });

  describe("Note input — Enter then Ctrl+Enter", () => {
    it("restores focus to dialog after Enter on Note input, enabling Ctrl+Enter save", async () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");
      const dialog = screen.getByRole("dialog");

      fireEvent.change(noteInput, { target: { value: "test note" } });
      fireEvent.keyDown(noteInput, { key: "Enter" });

      expect(noteInput).not.toBe(document.activeElement);
      expect(dialog).toContain(document.activeElement as HTMLElement);

      fireEvent.keyDown(dialog, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("preserves note value after Enter then Ctrl+Enter save", async () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");
      const dialog = screen.getByRole("dialog");

      fireEvent.change(noteInput, { target: { value: "my note" } });
      fireEvent.keyDown(noteInput, { key: "Enter" });

      expect((noteInput as HTMLInputElement).value).toBe("my note");

      fireEvent.keyDown(dialog, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });
  });

  describe("Focus target after Enter/Escape", () => {
    it("moves focus inside dialog after Rapid ID Enter", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      const dialog = screen.getByRole("dialog");

      fireEvent.keyDown(rapidIdInput, { key: "Enter" });

      expect(rapidIdInput).not.toBe(document.activeElement);
      expect(dialog).toContain(document.activeElement as HTMLElement);
    });

    it("resets Rapid ID value and moves focus inside dialog after Escape", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      const dialog = screen.getByRole("dialog");

      fireEvent.change(rapidIdInput, { target: { value: "99" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
      expect(rapidIdInput).not.toBe(document.activeElement);
      expect(dialog).toContain(document.activeElement as HTMLElement);
    });

    it("moves focus inside dialog after Note Enter", () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");
      const dialog = screen.getByRole("dialog");

      fireEvent.keyDown(noteInput, { key: "Enter" });

      expect(noteInput).not.toBe(document.activeElement);
      expect(dialog).toContain(document.activeElement as HTMLElement);
    });
  });

  describe("Ctrl+Enter still works directly without prior Enter", () => {
    it("triggers save via Ctrl+Enter from Rapid ID input without prior Enter", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");

      fireEvent.keyDown(rapidIdInput, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("triggers save via Ctrl+Enter from Note input without prior Enter", async () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");

      fireEvent.keyDown(noteInput, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });
  });
});

describe("ModalTemplate focus restoration — Ctrl+Enter after input blur", () => {
  beforeEach(() => {
    mockPlaySound.mockClear();
    mockGetLastPlayedSoundPath.mockClear();
    mockGetLastPlayedSoundPath.mockReturnValue(null);
  });

  it("triggers confirm shortcut via Ctrl+Enter after input blurs and focus moves to dialog", () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate isOpen onClose={() => {}} title="Focus Test" onConfirmShortcut={onConfirmShortcut}>
        <input aria-label="Test input" />
      </ModalTemplate>,
    );

    const input = screen.getByLabelText("Test input");
    const dialog = screen.getByRole("dialog", { name: "Focus Test" });

    input.focus();
    expect(input).toHaveFocus();

    fireEvent.blur(input);
    dialog.focus();

    expect(dialog).toHaveFocus();

    fireEvent.keyDown(dialog, { key: "Enter", ctrlKey: true });

    expect(onConfirmShortcut).toHaveBeenCalledTimes(1);
  });

  it("triggers confirm shortcut via Ctrl+Enter when focus is on dialog container after child blur", () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate isOpen onClose={() => {}} title="Blur Focus Test" onConfirmShortcut={onConfirmShortcut}>
        <input
          aria-label="Blur test input"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              e.stopPropagation();
              (e.target as HTMLInputElement).blur();
              (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
            }
          }}
        />
      </ModalTemplate>,
    );

    const input = screen.getByLabelText("Blur test input");
    const dialog = screen.getByRole("dialog", { name: "Blur Focus Test" });

    input.focus();
    fireEvent.keyDown(input, { key: "Enter" });

    expect(input).not.toBe(document.activeElement);
    expect(dialog).toContain(document.activeElement as HTMLElement);

    fireEvent.keyDown(dialog, { key: "Enter", ctrlKey: true });

    expect(onConfirmShortcut).toHaveBeenCalledTimes(1);
  });
});
