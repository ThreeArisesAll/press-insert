import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LibraryImportExportWizardModal } from "../components/modals/LibraryImportExportWizardModal";

const mockExportCustomLibrariesToFile = vi.fn();
const mockExportCustomLibrariesJson = vi.fn();
const mockDetectImportJsonFormat = vi.fn();
const mockImportCustomLibrariesJson = vi.fn();
const mockSaveExportJsonFile = vi.fn();
const mockListen = vi.fn();
const mockDialogSave = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: (...args: unknown[]) => mockDialogSave(...args),
}));

vi.mock("../api/tauri", () => ({
  exportCustomLibrariesToFile: (...args: unknown[]) => mockExportCustomLibrariesToFile(...args),
  exportCustomLibrariesJson: (...args: unknown[]) => mockExportCustomLibrariesJson(...args),
  saveExportJsonFile: (...args: unknown[]) => mockSaveExportJsonFile(...args),
  detectImportJsonFormat: (...args: unknown[]) => mockDetectImportJsonFormat(...args),
  importCustomLibrariesJson: (...args: unknown[]) => mockImportCustomLibrariesJson(...args),
}));

describe("LibraryImportExportWizardModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListen.mockResolvedValue(() => {});
    mockExportCustomLibrariesToFile.mockResolvedValue({
      file_path: "C:\\exports\\export.json",
      file_name: "export.json",
      library_count: 1,
      content_count: 2,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      note_image_count: 0,
      skipped_image_count: 0,
      skipped_video_count: 0,
      skipped_audio_count: 0,
      skipped_note_image_count: 0,
      warnings: [],
    });
    mockExportCustomLibrariesJson.mockResolvedValue({
      json_data: '{"format":"press-insert","version":1,"libraries":[]}',
      file_name: "export.json",
      library_count: 1,
      content_count: 2,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      note_image_count: 0,
      skipped_image_count: 0,
      skipped_video_count: 0,
      skipped_audio_count: 0,
      skipped_note_image_count: 0,
      warnings: [],
    });
    mockSaveExportJsonFile.mockResolvedValue(undefined);
    mockDialogSave.mockResolvedValue("C:\\exports\\export.json");
    mockDetectImportJsonFormat.mockResolvedValue({
      is_supported: true,
      detected_format: "press-insert",
      version: 1,
      library_count: 1,
      content_count: 1,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      note_image_count: 0,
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

    fireEvent.click(screen.getByRole("button", { name: /export json/i }));

    await waitFor(() => {
      expect(mockExportCustomLibrariesToFile).toHaveBeenCalledTimes(1);
    });
    expect(mockDialogSave).toHaveBeenCalledTimes(1);
    expect(mockExportCustomLibrariesToFile).toHaveBeenCalledWith(
      "C:\\exports\\export.json",
      "best-effort"
    );

    expect(await screen.findByText("Export completed successfully.")).toBeInTheDocument();
    expect(screen.getByText("Libraries: 1")).toBeInTheDocument();
    expect(screen.getByText("Contents: 2")).toBeInTheDocument();
    expect(screen.getByText("Images: 0")).toBeInTheDocument();
    expect(screen.getByText("Videos: 0")).toBeInTheDocument();
    expect(screen.getByText("Audios: 0")).toBeInTheDocument();
    expect(screen.getByText("Note images: 0")).toBeInTheDocument();
    expect(screen.getByText("Skipped images: 0")).toBeInTheDocument();
    expect(screen.getByText("Skipped videos: 0")).toBeInTheDocument();
    expect(screen.getByText("Skipped audios: 0")).toBeInTheDocument();
    expect(screen.getByText("Skipped note images: 0")).toBeInTheDocument();
    expect(screen.getByText("File: C:\\exports\\export.json")).toBeInTheDocument();
  });

  it("shows cancelled result when export path selection is cancelled", async () => {
    mockDialogSave.mockResolvedValueOnce(null);
    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /export json/i }));

    await waitFor(() => {
      expect(mockDialogSave).toHaveBeenCalledTimes(1);
    });

    expect(mockExportCustomLibrariesToFile).not.toHaveBeenCalled();
    expect(await screen.findByText("Export cancelled. No file was saved.")).toBeInTheDocument();
  });

  it("falls back to JSON export when streaming export fails", async () => {
    const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockExportCustomLibrariesToFile.mockRejectedValueOnce({ message: "command failed" });

    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /export json/i }));

    await waitFor(() => {
      expect(mockExportCustomLibrariesToFile).toHaveBeenCalledTimes(1);
      expect(mockExportCustomLibrariesJson).toHaveBeenCalledTimes(1);
      expect(mockSaveExportJsonFile).toHaveBeenCalledWith(
        "C:\\exports\\export.json",
        '{"format":"press-insert","version":1,"libraries":[]}'
      );
    });

    expect(
      await screen.findByText("Export completed successfully (fallback mode).")
    ).toBeInTheDocument();
    expect(consoleWarnSpy).toHaveBeenCalled();
    consoleWarnSpy.mockRestore();
  });

  it("runs import flow from file detection to import", async () => {
    const onImportFinished = vi.fn().mockResolvedValue(undefined);
    render(
      <LibraryImportExportWizardModal
        isOpen
        onClose={vi.fn()}
        onImportFinished={onImportFinished}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['{"format":"press-insert","version":1,"libraries":[]}'], "import.json", {
      type: "application/json",
    });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(mockDetectImportJsonFormat).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(await screen.findByRole("button", { name: /^import$/i }));

    await waitFor(() => {
      expect(mockImportCustomLibrariesJson).toHaveBeenCalledTimes(1);
    });
    expect(mockDetectImportJsonFormat).toHaveBeenCalledWith({
      jsonData: '{"format":"press-insert","version":1,"libraries":[]}',
      fileName: "import.json",
    });
    expect(mockImportCustomLibrariesJson).toHaveBeenCalledWith(
      {
        jsonData: '{"format":"press-insert","version":1,"libraries":[]}',
        fileName: "import.json",
      },
      "incremental"
    );

    expect(onImportFinished).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Import completed successfully.")).toBeInTheDocument();
  });

  it("closes modal when clicking Close in import mode step", async () => {
    const onClose = vi.fn();
    render(<LibraryImportExportWizardModal isOpen onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['{"format":"press-insert","version":1,"libraries":[]}'], "import.json", {
      type: "application/json",
    });
    fireEvent.change(input, { target: { files: [file] } });

    const importButton = await screen.findByRole("button", { name: /^import$/i });
    const actions = importButton.parentElement as HTMLElement;
    const closeButton = within(actions).getByRole("button", { name: /^close$/i });
    fireEvent.click(closeButton);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows an error message when selected JSON format is unsupported", async () => {
    mockDetectImportJsonFormat.mockResolvedValueOnce({
      is_supported: false,
      detected_format: "unknown",
      version: null,
      library_count: 0,
      content_count: 0,
      image_count: 0,
      video_count: 0,
      audio_count: 0,
      note_image_count: 0,
      message: "Unsupported import format",
    });

    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['{"hello":"world"}'], "wrong.json", {
      type: "application/json",
    });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(mockDetectImportJsonFormat).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByText("Unsupported import format")).toBeInTheDocument();
  });

  it("detects and imports CopyQ .cpq files as binary payloads", async () => {
    const onImportFinished = vi.fn().mockResolvedValue(undefined);
    render(
      <LibraryImportExportWizardModal
        isOpen
        onClose={vi.fn()}
        onImportFinished={onImportFinished}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /import file/i }));

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([0, 1, 2, 3])], "export.cpq", {
      type: "application/octet-stream",
    });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(mockDetectImportJsonFormat).toHaveBeenCalledTimes(1);
    });

    const detectionPayload = mockDetectImportJsonFormat.mock.calls[0][0];
    expect(detectionPayload).toMatchObject({
      fileName: "export.cpq",
    });
    expect(detectionPayload.jsonData).toBeUndefined();
    expect(detectionPayload.fileDataBase64).toBe("AAECAw==");

    fireEvent.click(await screen.findByRole("button", { name: /^import$/i }));

    await waitFor(() => {
      expect(mockImportCustomLibrariesJson).toHaveBeenCalledTimes(1);
    });

    expect(mockImportCustomLibrariesJson).toHaveBeenCalledWith(
      {
        fileName: "export.cpq",
        fileDataBase64: "AAECAw==",
      },
      "incremental"
    );
    expect(onImportFinished).toHaveBeenCalledTimes(1);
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
        })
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
    const progressListeners: Array<
      (event: { payload: { percent: number; message: string } }) => void
    > = [];
    mockListen.mockImplementation(
      (
        eventName: string,
        callback: (event: { payload: { percent: number; message: string } }) => void
      ) => {
        if (eventName === "data-transfer://progress") {
          progressListeners.push(callback);
        }
        return Promise.resolve(() => {});
      }
    );
    mockDialogSave.mockImplementationOnce(() => new Promise(() => {}));

    render(<LibraryImportExportWizardModal isOpen onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /export json/i }));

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
