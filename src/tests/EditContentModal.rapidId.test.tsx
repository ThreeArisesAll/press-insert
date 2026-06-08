import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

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

const licenseStoreState = { isPro: true };

const mockIsTauriEnvironment = vi.hoisted(() => vi.fn(() => true));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: mockIsTauriEnvironment }));

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: typeof modalStoreState) => unknown) =>
    selector ? selector(modalStoreState) : modalStoreState,
  ),
  useContentDataStore: vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
    selector ? selector(contentStoreState) : contentStoreState,
  ),
  useNotificationStore: { getState: () => ({ enqueue: vi.fn() }) },
}));

vi.mock("../store/useLicenseStore", () => ({ useIsPro: vi.fn(() => licenseStoreState.isPro) }));

vi.mock("../api", () => ({ setContentTags: vi.fn(async () => ({ content: baseContent, truncated_tags: [] })) }));

describe("EditContentModal Rapid ID field", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsTauriEnvironment.mockReturnValue(true);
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

  it("shows editable Rapid ID input for premium users", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    expect(rapidIdInput).toBeTruthy();
    expect((rapidIdInput as HTMLInputElement).value).toBe("7");
  });

  it("shows read-only Rapid ID for non-premium users", () => {
    licenseStoreState.isPro = false;
    render(<EditContentModal />);
    expect(screen.queryByPlaceholderText("Enter Rapid ID")).toBeFalsy();
    expect(screen.getByText("7")).toBeTruthy();
    licenseStoreState.isPro = true;
  });

  it("does not call update_content_rapid_id on save when non-premium", async () => {
    licenseStoreState.isPro = false;
    render(<EditContentModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
    });
    expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
    licenseStoreState.isPro = true;
  });

  it("calls update_content_rapid_id on save when Rapid ID changed", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(7), rapid_id: asContentId(99) } });
    });
  });

  it("does not call update_content_rapid_id when Rapid ID unchanged", async () => {
    render(<EditContentModal />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
    });
  });

  it("silently skips rapid ID update when input is empty on save", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
    });
    expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
    expect(closeModal).toHaveBeenCalledWith("editContent");
  });

  it("filters non-numeric characters in Rapid ID input", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "1a2b3" } });
    expect((rapidIdInput as HTMLInputElement).value).toBe("123");
  });

  it("shows error and prevents save for duplicate Rapid ID", async () => {
    const mockEnqueue = vi.fn();
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "update_content") {
        return { ...baseContent, updated_at: 2 };
      }
      if (command === "update_content_rapid_id") {
        throw new Error("Rapid ID 99 is already in use");
      }
      return null;
    });

    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    });

    expect(closeModal).not.toHaveBeenCalled();
  });

  it("shows error and prevents save for invalid (zero) Rapid ID", async () => {
    const mockEnqueue = vi.fn();
    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    });

    expect(closeModal).not.toHaveBeenCalled();
  });

  it("resets rapid ID input to current value on duplicate Rapid ID error", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "update_content") {
        return { ...baseContent, updated_at: 2 };
      }
      if (command === "update_content_rapid_id") {
        throw new Error("Rapid ID 99 is already in use");
      }
      return null;
    });

    const mockEnqueue = vi.fn();
    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalled();
    });

    expect((rapidIdInput as HTMLInputElement).value).toBe("7");
  });

  it("resets rapid ID input to current value on invalid (zero) Rapid ID", async () => {
    const mockEnqueue = vi.fn();
    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalled();
    });

    expect((rapidIdInput as HTMLInputElement).value).toBe("7");
  });

  it("shows raw error message for non-duplicate backend error on save", async () => {
    const mockEnqueue = vi.fn();
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "update_content") {
        return { ...baseContent, updated_at: 2 };
      }
      if (command === "update_content_rapid_id") {
        throw new Error("Database connection lost");
      }
      return null;
    });

    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Database connection lost", type: "error" }),
      );
    });

    expect(closeModal).not.toHaveBeenCalled();
  });

  it("blocks input clearly exceeding MAX_RAPID_ID", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "9007199254740992" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(invoke).not.toHaveBeenCalledWith(
      "update_content_rapid_id",
      expect.objectContaining({ input: expect.objectContaining({ rapid_id: asContentId(9007199254740992) }) }),
    );
  });

  it("preserves previous Rapid ID and closes modal when input exceeds MAX_RAPID_ID on save", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "9007199254740992" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
    });
    expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
    expect(closeModal).toHaveBeenCalledWith("editContent");
  });

  it("accepts Rapid ID at exactly MAX_RAPID_ID boundary (9007199254740991)", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "9007199254740991" } });
    expect((rapidIdInput as HTMLInputElement).value).toBe("9007199254740991");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(7), rapid_id: asContentId(9007199254740991) } });
    });
  });

  it("accepts Rapid ID at minimum valid value (1)", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(7), rapid_id: asContentId(1) } });
    });
  });

  it("resets rapid ID input on blur when value is invalid (zero)", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "0" } });
    fireEvent.blur(rapidIdInput);

    await waitFor(() => {
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
    });
  });

  it("resets rapid ID input on blur when value is empty", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "" } });
    fireEvent.blur(rapidIdInput);

    await waitFor(() => {
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
    });
  });

  it("preserves valid Rapid ID on blur when value changed", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "55" } });
    fireEvent.blur(rapidIdInput);

    await waitFor(() => {
      expect((rapidIdInput as HTMLInputElement).value).toBe("55");
    });
  });

  it("does not call update_content_rapid_id on blur when value unchanged", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.blur(rapidIdInput);

    expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
  });

  it("does not call update_content_rapid_id on blur when value changed", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "55" } });
    fireEvent.blur(rapidIdInput);

    expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
  });

  it("does not call API for input clearly exceeding MAX_RAPID_ID after valid input", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "9007199254740991" } });
    fireEvent.change(rapidIdInput, { target: { value: "9007199254740992" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(invoke).not.toHaveBeenCalledWith(
      "update_content_rapid_id",
      expect.objectContaining({ input: expect.objectContaining({ rapid_id: asContentId(9007199254740992) }) }),
    );
  });

  it("filters negative sign from Rapid ID input", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "-5" } });
    expect((rapidIdInput as HTMLInputElement).value).toBe("5");
  });

  it("preserves valid Rapid ID state when input clearly exceeding max is attempted", async () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "9007199254740991" } });
    fireEvent.change(rapidIdInput, { target: { value: "9007199254740992" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(7), rapid_id: asContentId(9007199254740991) } });
    });
  });

  it("blocks input of more than 16 zeros", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "00000000000000000" } });
    expect((rapidIdInput as HTMLInputElement).value).toBe("7");
  });

  it("normalizes leading zeros in Rapid ID input", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "007" } });
    expect((rapidIdInput as HTMLInputElement).value).toBe("7");
  });

  it("preserves zero as intermediate input for blur reset", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "0" } });
    expect((rapidIdInput as HTMLInputElement).value).toBe("0");
  });

  it("shows error toast on blur when Rapid ID is invalid (zero)", async () => {
    const mockEnqueue = vi.fn();
    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "0" } });
    fireEvent.blur(rapidIdInput);

    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    });
  });

  it("shows error toast on blur when Rapid ID is empty", async () => {
    const mockEnqueue = vi.fn();
    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "" } });
    fireEvent.blur(rapidIdInput);

    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    });
  });

  it("does not show error toast on blur when Rapid ID is valid and changed", async () => {
    const mockEnqueue = vi.fn();
    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "55" } });
    fireEvent.blur(rapidIdInput);

    expect(mockEnqueue).not.toHaveBeenCalled();
    expect((rapidIdInput as HTMLInputElement).value).toBe("55");
  });

  it("restores original Rapid ID on Escape key", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "99" } });
    fireEvent.keyDown(rapidIdInput, { key: "Escape" });

    expect((rapidIdInput as HTMLInputElement).value).toBe("7");
  });

  it("does not call API on Escape key", () => {
    render(<EditContentModal />);
    const rapidIdInput = screen.getByLabelText("Rapid ID");
    fireEvent.change(rapidIdInput, { target: { value: "99" } });
    fireEvent.keyDown(rapidIdInput, { key: "Escape" });

    expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
  });

  it("shows Pro feature toast when non-premium user clicks Rapid ID span", async () => {
    licenseStoreState.isPro = false;
    const mockEnqueue = vi.fn();
    const { useNotificationStore } = await import("../store");
    vi.spyOn(useNotificationStore, "getState").mockReturnValue({ enqueue: mockEnqueue } as never);

    render(<EditContentModal />);
    const rapidIdSpan = screen.getByText("7");
    fireEvent.click(rapidIdSpan);

    expect(mockEnqueue).toHaveBeenCalledWith(expect.objectContaining({ type: "info" }));
    licenseStoreState.isPro = true;
  });

  it("non-premium Rapid ID span has cursor-pointer style", () => {
    licenseStoreState.isPro = false;
    render(<EditContentModal />);
    const rapidIdSpan = screen.getByText("7");
    expect(rapidIdSpan.className).toContain("cursor-pointer");
    licenseStoreState.isPro = true;
  });

  describe("Enter key behavior", () => {
    it("blurs Rapid ID input on Enter key", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.change(rapidIdInput, { target: { value: "55" } });
      fireEvent.keyDown(rapidIdInput, { key: "Enter" });

      expect(rapidIdInput).not.toBe(document.activeElement);
      expect((rapidIdInput as HTMLInputElement).value).toBe("55");
    });

    it("does not blur Rapid ID input on Ctrl+Enter (lets it bubble to modal save)", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.change(rapidIdInput, { target: { value: "55" } });
      fireEvent.keyDown(rapidIdInput, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("does not blur Rapid ID input on Meta+Enter (lets it bubble to modal save)", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.change(rapidIdInput, { target: { value: "55" } });
      fireEvent.keyDown(rapidIdInput, { key: "Enter", metaKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("stops propagation on pure Enter to prevent modal save", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.change(rapidIdInput, { target: { value: "55" } });
      fireEvent.keyDown(rapidIdInput, { key: "Enter" });

      expect(invoke).not.toHaveBeenCalledWith("update_content", expect.any(Object));
      expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
    });

    it("blurs Note input on Enter key", () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");
      fireEvent.change(noteInput, { target: { value: "test note" } });
      fireEvent.keyDown(noteInput, { key: "Enter" });

      expect(noteInput).not.toBe(document.activeElement);
    });

    it("does not blur Note input on Ctrl+Enter (lets it bubble to modal save)", async () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");
      fireEvent.change(noteInput, { target: { value: "test note" } });
      fireEvent.keyDown(noteInput, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });
  });

  describe("Ctrl+Enter save shortcut", () => {
    it("triggers save via Ctrl+Enter from textarea", async () => {
      render(<EditContentModal />);
      const textarea = screen.getByPlaceholderText("Enter text content...");
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("triggers save via Ctrl+Enter from Rapid ID input", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.keyDown(rapidIdInput, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("triggers save via Ctrl+Enter from Note input", async () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");
      fireEvent.keyDown(noteInput, { key: "Enter", ctrlKey: true });

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      });
    });

    it("does not trigger save on Ctrl+Enter when save is disabled (empty text)", () => {
      contentStoreState.contents = [{ ...baseContent, text_value: "" }];
      render(<EditContentModal />);
      const textarea = screen.getByPlaceholderText("Enter text content...");
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

      expect(invoke).not.toHaveBeenCalled();
      contentStoreState.contents = [{ ...baseContent }];
    });
  });

  describe("browser mode (isDesktopApp=false)", () => {
    beforeEach(() => {
      mockIsTauriEnvironment.mockReturnValue(false);
    });

    it("updates rapid_id locally without calling invoke when Rapid ID changed", async () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.change(rapidIdInput, { target: { value: "99" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
      });

      expect(updateContent).toHaveBeenCalledWith(7, expect.objectContaining({ rapid_id: asContentId(99) }));
    });

    it("does not call update_content_rapid_id on save when non-premium in browser mode", async () => {
      licenseStoreState.isPro = false;
      render(<EditContentModal />);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(invoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
      });
      licenseStoreState.isPro = true;
    });
  });

  describe("Two-stage Escape behavior", () => {
    it("does not close modal on Escape from Rapid ID input", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "99" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
    });

    it("closes modal on Escape when Rapid ID input is not focused", () => {
      render(<EditContentModal />);
      fireEvent.keyDown(document, { key: "Escape" });

      expect(closeModal).toHaveBeenCalledWith("editContent");
    });

    it("closes modal on second Escape after Rapid ID Escape", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "99" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();

      fireEvent.keyDown(document, { key: "Escape" });

      expect(closeModal).toHaveBeenCalledWith("editContent");
    });

    it("does not close modal on Escape from Rapid ID input when value is unchanged", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.focus(rapidIdInput);
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
    });

    it("does not close modal on Escape from Rapid ID input when input is empty", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
    });

    it("resets Rapid ID to original value on first Escape, then closes on second", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "42" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");

      fireEvent.keyDown(document, { key: "Escape" });

      expect(closeModal).toHaveBeenCalledWith("editContent");
    });

    it("does not close modal on Escape from Rapid ID input with boundary value 1", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "1" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
    });

    it("does not close modal on Escape from Rapid ID input with MAX_RAPID_ID", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");
      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "9007199254740991" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");
    });

    it("allows repeated Escape cycles: edit → Esc → edit → Esc → close", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID");

      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "50" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");

      fireEvent.focus(rapidIdInput);
      fireEvent.change(rapidIdInput, { target: { value: "88" } });
      fireEvent.keyDown(rapidIdInput, { key: "Escape" });

      expect(closeModal).not.toHaveBeenCalled();
      expect((rapidIdInput as HTMLInputElement).value).toBe("7");

      fireEvent.keyDown(document, { key: "Escape" });

      expect(closeModal).toHaveBeenCalledWith("editContent");
    });

    it("closes modal on Escape when focus is on textarea, not Rapid ID input", () => {
      render(<EditContentModal />);
      const textarea = screen.getByPlaceholderText("Enter text content...");

      fireEvent.focus(textarea);
      fireEvent.keyDown(textarea, { key: "Escape" });

      expect(closeModal).toHaveBeenCalledWith("editContent");
    });

    it("closes modal on Escape when focus is on Note input, not Rapid ID input", () => {
      render(<EditContentModal />);
      const noteInput = screen.getByPlaceholderText("Add a note...");

      fireEvent.focus(noteInput);
      fireEvent.keyDown(noteInput, { key: "Escape" });

      expect(closeModal).toHaveBeenCalledWith("editContent");
    });
  });

  describe("Rapid ID auto-select on focus", () => {
    let rafSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
        cb(performance.now());
        return 0;
      });
    });

    afterEach(() => {
      rafSpy.mockRestore();
    });

    it("selects all text when Rapid ID input receives focus", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID") as HTMLInputElement;

      fireEvent.focus(rapidIdInput);

      expect(rafSpy).toHaveBeenCalledTimes(1);
      expect(rapidIdInput.selectionStart).toBe(0);
      expect(rapidIdInput.selectionEnd).toBe(rapidIdInput.value.length);
    });

    it("selects all text after re-focusing Rapid ID input", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID") as HTMLInputElement;

      fireEvent.focus(rapidIdInput);
      expect(rapidIdInput.selectionStart).toBe(0);
      expect(rapidIdInput.selectionEnd).toBe(rapidIdInput.value.length);

      fireEvent.blur(rapidIdInput);
      fireEvent.focus(rapidIdInput);

      expect(rapidIdInput.selectionStart).toBe(0);
      expect(rapidIdInput.selectionEnd).toBe(rapidIdInput.value.length);
    });

    it("selects all text when Rapid ID input receives focus with modified value", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID") as HTMLInputElement;

      fireEvent.change(rapidIdInput, { target: { value: "42" } });
      fireEvent.focus(rapidIdInput);

      expect(rapidIdInput.selectionStart).toBe(0);
      expect(rapidIdInput.selectionEnd).toBe(rapidIdInput.value.length);
    });

    it("uses requestAnimationFrame to defer select call", () => {
      render(<EditContentModal />);
      const rapidIdInput = screen.getByLabelText("Rapid ID") as HTMLInputElement;

      rafSpy.mockClear();
      fireEvent.focus(rapidIdInput);

      expect(rafSpy).toHaveBeenCalledTimes(1);
    });
  });
});
