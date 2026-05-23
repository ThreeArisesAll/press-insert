import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "./testUtils";
import { LibraryImportExportWizardModal } from "../components/modals/LibraryImportExportWizardModal";

const mockExportCustomLibrariesToFile = vi.fn();
const mockDetectImportJsonFormat = vi.fn();
const mockImportCustomLibrariesJson = vi.fn();
const mockListen = vi.fn();
const mockDialogSave = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));

vi.mock("@tauri-apps/plugin-dialog", () => ({ save: (...args: unknown[]) => mockDialogSave(...args) }));

vi.mock("../api/tauri", () => ({
  exportCustomLibrariesToFile: (...args: unknown[]) => mockExportCustomLibrariesToFile(...args),
  detectImportJsonFormat: (...args: unknown[]) => mockDetectImportJsonFormat(...args),
  importCustomLibrariesJson: (...args: unknown[]) => mockImportCustomLibrariesJson(...args),
}));

describe("LibraryImportExportWizardModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListen.mockResolvedValue(() => {});
    mockExportCustomLibrariesToFile.mockResolvedValue({
      file_path: "C:\\exports\\export.zip",
      file_name: "export.zip",
      used_fallback: false,
      library_count: 1,
      content_count: 2,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      skipped_image_count: 0,
      skipped_video_count: 0,
      skipped_audio_count: 0,
      warnings: [],
    });
    mockDialogSave.mockResolvedValue("C:\\exports\\export.zip");
    mockDetectImportJsonFormat.mockResolvedValue({
      is_supported: true,
      detected_format: "press-insert",
      version: 1,
      library_count: 1,
      content_count: 1,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      message: "Import format is supported",
    });
    mockImportCustomLibrariesJson.mockResolvedValue({
      detected_format: "press-insert",
      version: 1,
      mode: "incremental",
      libraries_processed: 1,
      contents_added: 1,
      contents_updated: 0,
      contents_skipped: 0,
    });

    Object.defineProperty(window, "__TAURI__", {
      value: { core: { invoke: vi.fn() } },
      writable: true,
      configurable: true,
    });
  });

  it("runs export flow and shows summary", async () => {
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /export zip/i }));

    await waitFor(() => {
      expect(mockExportCustomLibrariesToFile).toHaveBeenCalledTimes(1);
    });
    expect(mockDialogSave).toHaveBeenCalledTimes(1);
    expect(mockExportCustomLibrariesToFile).toHaveBeenCalledWith("C:\\exports\\export.zip", "best-effort");

    expect(await screen.findByText("Export completed successfully.")).toBeInTheDocument();
    expect(screen.getByText("Libraries: 1")).toBeInTheDocument();
    expect(screen.getByText("Contents: 2")).toBeInTheDocument();
    expect(screen.getByText("Images: 0")).toBeInTheDocument();
    expect(screen.getByText("Videos: 0")).toBeInTheDocument();
    expect(screen.getByText("Audios: 0")).toBeInTheDocument();
    // Note images stats merged into images count
    expect(screen.getByText("Skipped images: 0")).toBeInTheDocument();
    expect(screen.getByText("Skipped videos: 0")).toBeInTheDocument();
    expect(screen.getByText("Skipped audios: 0")).toBeInTheDocument();
    // Skipped note images stats merged into skipped images count
    expect(screen.getByText("File: C:\\exports\\export.zip")).toBeInTheDocument();
  });

  it("disables import and export actions for free users", async () => {
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} isPremiumUser={false} />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Import and export are unavailable on the free plan. Please activate your license to continue.",
    );
    expect(alert).toHaveClass("border-destructive/20", "bg-destructive/10", "text-destructive");

    const exportButton = screen.getByRole("button", { name: /export zip/i });
    const importButton = screen.getByRole("button", { name: /import file/i });
    expect(exportButton).toBeDisabled();
    expect(importButton).toBeDisabled();

    fireEvent.click(exportButton);
    fireEvent.click(importButton);

    await waitFor(() => {
      expect(mockDialogSave).not.toHaveBeenCalled();
      expect(mockExportCustomLibrariesToFile).not.toHaveBeenCalled();
      expect(mockDetectImportJsonFormat).not.toHaveBeenCalled();
      expect(mockImportCustomLibrariesJson).not.toHaveBeenCalled();
    });
  });

  it("shows cancelled result when export path selection is cancelled", async () => {
    mockDialogSave.mockResolvedValueOnce(null);
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /export zip/i }));

    await waitFor(() => {
      expect(mockDialogSave).toHaveBeenCalledTimes(1);
    });

    expect(mockExportCustomLibrariesToFile).not.toHaveBeenCalled();
    expect(await screen.findByText("Export canceled. No file was saved.")).toBeInTheDocument();
  });

  it("shows fallback mode summary when backend reports fallback", async () => {
    mockExportCustomLibrariesToFile.mockResolvedValueOnce({
      file_path: "C:\\exports\\export.zip",
      file_name: "export.zip",
      used_fallback: true,
      library_count: 1,
      content_count: 2,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      skipped_image_count: 0,
      skipped_video_count: 0,
      skipped_audio_count: 0,
      warnings: ["Streaming export failed and fallback was used"],
    });

    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /export zip/i }));

    await waitFor(() => {
      expect(mockExportCustomLibrariesToFile).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByText("Export completed successfully (fallback mode).")).toBeInTheDocument();
  });

  it("runs import flow from file detection to import", async () => {
    const onImportFinished = vi.fn().mockResolvedValue(undefined);
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} onImportFinished={onImportFinished} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "import.zip", { type: "application/zip" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(mockDetectImportJsonFormat).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(await screen.findByRole("button", { name: /^import$/i }));

    await waitFor(() => {
      expect(mockImportCustomLibrariesJson).toHaveBeenCalledTimes(1);
    });
    expect(mockDetectImportJsonFormat).toHaveBeenCalledWith({ fileName: "import.zip", fileDataBase64: "UEsDBA==" });
    expect(mockImportCustomLibrariesJson).toHaveBeenCalledWith(
      { fileName: "import.zip", fileDataBase64: "UEsDBA==" },
      "incremental",
    );

    expect(onImportFinished).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Import completed successfully.")).toBeInTheDocument();
  });

  it("closes modal when clicking Close in import mode step", async () => {
    const onClose = vi.fn();
    render(<LibraryImportExportWizardModal isOpen onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "import.zip", { type: "application/zip" });
    fireEvent.change(input, { target: { files: [file] } });

    const importButton = await screen.findByRole("button", { name: /^import$/i });
    const actions = importButton.parentElement as HTMLElement;
    const closeButton = within(actions).getByRole("button", { name: /^close$/i });
    fireEvent.click(closeButton);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows Close and Back buttons in import-file step", async () => {
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    await waitFor(() => {
      expect(screen.getByText("Choose a Press Insert ZIP file:")).toBeInTheDocument();
    });

    const buttons = screen.getAllByRole("button");
    const closeButton = buttons.find((b) => b.textContent?.match(/^close$/i));
    const backButton = buttons.find((b) => b.textContent?.match(/^back$/i));
    expect(closeButton).toBeDefined();
    expect(backButton).toBeDefined();
  });

  it("returns to select step when clicking Back in import-file step", async () => {
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    await waitFor(() => {
      expect(screen.getByText("Choose a Press Insert ZIP file:")).toBeInTheDocument();
    });

    const buttons = screen.getAllByRole("button");
    const backButton = buttons.find((b) => b.textContent?.match(/^back$/i));
    expect(backButton).toBeDefined();
    fireEvent.click(backButton!);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /export zip/i })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /import file/i })).toBeInTheDocument();

    const remainingButtons = screen.getAllByRole("button");
    expect(remainingButtons.some((b) => b.textContent?.match(/^back$/i))).toBe(false);
  });

  it("closes modal when clicking Close in import-file step", async () => {
    const onClose = vi.fn();
    render(<LibraryImportExportWizardModal isOpen onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    await waitFor(() => {
      expect(screen.getByText("Choose a Press Insert ZIP file:")).toBeInTheDocument();
    });

    const buttons = screen.getAllByRole("button");
    const closeButton = buttons.find((b) => b.textContent?.match(/^close$/i));
    expect(closeButton).toBeDefined();
    fireEvent.click(closeButton!);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("clears error when returning to select step from import-file via Back", async () => {
    mockDetectImportJsonFormat.mockRejectedValueOnce(new Error("Network error"));
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "import.zip", { type: "application/zip" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });

    const buttons = screen.getAllByRole("button");
    const backButton = buttons.find((b) => b.textContent?.match(/^back$/i));
    expect(backButton).toBeDefined();
    fireEvent.click(backButton!);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /import file/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not show Back button in select step", () => {
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    expect(screen.getByRole("button", { name: /export zip/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /import file/i })).toBeInTheDocument();

    const buttons = screen.getAllByRole("button");
    expect(buttons.some((b) => b.textContent?.match(/^back$/i))).toBe(false);
  });

  it("does not show bottom action buttons in running step", async () => {
    mockDialogSave.mockImplementationOnce(() => new Promise(() => {}));
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /export zip/i }));

    await waitFor(() => {
      expect(screen.getByText("Exporting data...")).toBeInTheDocument();
    });

    const buttons = screen.getAllByRole("button");
    expect(buttons.some((b) => b.textContent?.match(/^close$/i))).toBe(false);
    expect(buttons.some((b) => b.textContent?.match(/^back$/i))).toBe(false);
  });

  it("shows an error message when selected ZIP format is unsupported", async () => {
    mockDetectImportJsonFormat.mockResolvedValueOnce({
      is_supported: false,
      detected_format: "unknown",
      version: null,
      library_count: 0,
      content_count: 0,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      message: "Unsupported import format",
    });

    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "wrong.zip", { type: "application/zip" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(mockDetectImportJsonFormat).toHaveBeenCalledTimes(1);
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unsupported import format");
    expect(alert).toHaveClass("border-destructive/20", "bg-destructive/10", "text-destructive");
  });

  it("rejects unsupported file extension before backend detection", async () => {
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0x7b, 0x7d])], "wrong.json", { type: "application/json" });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText("Unsupported import file type. Please choose a .zip file.")).toBeInTheDocument();
    expect(mockDetectImportJsonFormat).not.toHaveBeenCalled();
  });

  it("unsubscribes all listeners when modal closes", async () => {
    const unlistenProgress = vi.fn();
    const unlistenCompleted = vi.fn();
    const unlistenFailed = vi.fn();
    mockListen
      .mockResolvedValueOnce(unlistenProgress)
      .mockResolvedValueOnce(unlistenCompleted)
      .mockResolvedValueOnce(unlistenFailed);

    const { rerender } = render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    await waitFor(() => {
      expect(mockListen).toHaveBeenCalledTimes(3);
    });

    rerender(<LibraryImportExportWizardModal isOpen={false} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(unlistenProgress).toHaveBeenCalledTimes(1);
      expect(unlistenCompleted).toHaveBeenCalledTimes(1);
      expect(unlistenFailed).toHaveBeenCalledTimes(1);
    });
  });

  it("cleans up late listener registration after modal closes", async () => {
    let resolveFirstListener: ((value: () => void) => void) | null = null;
    const lateUnlisten = vi.fn();

    mockListen.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstListener = resolve as (value: () => void) => void;
        }),
    );

    const { rerender } = render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);
    rerender(<LibraryImportExportWizardModal isOpen={false} onClose={vi.fn()} />);

    expect(resolveFirstListener).not.toBeNull();
    resolveFirstListener?.(lateUnlisten);

    await waitFor(() => {
      expect(lateUnlisten).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps import/export progress animation forward when progress events go backward", async () => {
    const progressListeners: Array<(event: { payload: { percent: number; message: string } }) => void> = [];
    mockListen.mockImplementation(
      (eventName: string, callback: (event: { payload: { percent: number; message: string } }) => void) => {
        if (eventName === "data-transfer://progress") {
          progressListeners.push(callback);
        }
        return Promise.resolve(() => {});
      },
    );
    mockDialogSave.mockImplementationOnce(() => new Promise(() => {}));

    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /export zip/i }));

    await screen.findByText("Exporting data...");
    expect(progressListeners.length).toBe(1);

    act(() => {
      progressListeners[0]({ payload: { percent: 60, message: "step-1" } });
    });
    const progressFill = screen.getByTestId("data-transfer-progress-fill");
    await waitFor(() => {
      expect(progressFill).toHaveStyle({ transform: "scaleX(0.6)" });
    });

    act(() => {
      progressListeners[0]({ payload: { percent: 40, message: "step-2" } });
    });
    await waitFor(() => {
      expect(progressFill).toHaveStyle({ transform: "scaleX(0.6)" });
    });
  });
});
