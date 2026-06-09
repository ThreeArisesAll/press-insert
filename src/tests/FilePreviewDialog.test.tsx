import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { FilePreviewDialog } from "../components/modals/FilePreviewDialog";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
  convertFileSrc: (path: string) => path,
}));

const mockPlaySound = vi.fn();
vi.mock("../utils/sound", () => ({
  playSound: (...args: unknown[]) => mockPlaySound(...args),
  getLastPlayedSoundPath: vi.fn(() => null),
}));

describe("FilePreviewDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue({ size: 1024 });
  });

  describe("routing", () => {
    it("renders ImagePreviewDialog for image files", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/photo.jpg" />);
      const img = screen.getByRole("img");
      expect(img).toBeInTheDocument();
    });

    it("renders VideoPreviewDialog for video files", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/video.mp4" />);
      const video = document.querySelector("video");
      expect(video).toBeInTheDocument();
    });

    it("renders AudioPreviewDialog for audio files", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/audio.mp3" />);
      const audio = document.querySelector("audio");
      expect(audio).toBeInTheDocument();
    });

    it("renders GenericFileInfoDialog for generic files", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/document.pdf" />);
      expect(screen.getByText("document.pdf")).toBeInTheDocument();
    });

    it("returns null when filePath is empty", () => {
      const { container } = render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="" />);
      expect(container.innerHTML).toBe("");
    });
  });

  describe("GenericFileInfoDialog", () => {
    it("renders file info title", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/report.xlsx" />);
      const titles = screen.getAllByText("File Info");
      expect(titles.length).toBeGreaterThanOrEqual(1);
    });

    it("renders file name", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/report.xlsx" />);
      expect(screen.getByText("report.xlsx")).toBeInTheDocument();
    });

    it("renders file path", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/report.xlsx" />);
      expect(screen.getByText("/tmp/report.xlsx")).toBeInTheDocument();
    });

    it("renders file extension badge", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/report.xlsx" />);
      expect(screen.getByText("xlsx")).toBeInTheDocument();
    });

    it("does not render extension badge for files without extension", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/Makefile" />);
      expect(screen.getByText("Makefile")).toBeInTheDocument();
      // "makefile" should not appear as an extension badge
      expect(screen.queryByText("makefile")).not.toBeInTheDocument();
    });

    it("renders file size when available", async () => {
      mockInvoke.mockResolvedValue({ size: 2048 });
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/document.pdf" />);
      expect(await screen.findByText("2.0 KB")).toBeInTheDocument();
    });

    it("renders X close button in top-right corner", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/document.pdf" />);
      const xButton = screen.getByLabelText("Close preview");
      expect(xButton).toBeInTheDocument();
      expect(xButton.className).toContain("absolute");
      expect(xButton.className).toContain("right-6");
      expect(xButton.className).toContain("top-6");
    });

    it("renders close preview text button", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/document.pdf" />);
      // The "Close preview" text button (not the X icon button)
      const buttons = screen.getAllByRole("button");
      const textCloseButton = buttons.find(
        (btn) => btn.textContent?.trim() === "Close preview" && !btn.hasAttribute("aria-label"),
      );
      expect(textCloseButton).toBeInTheDocument();
    });

    it("renders open in system button with translated text", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/document.pdf" />);
      const openButton = screen.getByRole("button", { name: "Open in system" });
      expect(openButton).toBeInTheDocument();
    });

    it("calls onOpenChange with false when X button is clicked", () => {
      const onOpenChange = vi.fn();
      render(<FilePreviewDialog isOpen={true} onOpenChange={onOpenChange} filePath="/tmp/document.pdf" />);

      const xButton = screen.getByLabelText("Close preview");
      fireEvent.click(xButton);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it("calls onOpenChange with false when text close button is clicked", () => {
      const onOpenChange = vi.fn();
      render(<FilePreviewDialog isOpen={true} onOpenChange={onOpenChange} filePath="/tmp/document.pdf" />);

      const buttons = screen.getAllByRole("button");
      const textCloseButton = buttons.find(
        (btn) => btn.textContent?.trim() === "Close preview" && !btn.hasAttribute("aria-label"),
      );
      fireEvent.click(textCloseButton!);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it("plays cancel sound when X button is clicked", () => {
      const onOpenChange = vi.fn();
      render(<FilePreviewDialog isOpen={true} onOpenChange={onOpenChange} filePath="/tmp/document.pdf" />);

      const xButton = screen.getByLabelText("Close preview");
      fireEvent.click(xButton);
      expect(mockPlaySound).toHaveBeenCalledWith("/sounds/cancel-1.mp3");
    });

    it("plays cancel sound when text close button is clicked", () => {
      const onOpenChange = vi.fn();
      render(<FilePreviewDialog isOpen={true} onOpenChange={onOpenChange} filePath="/tmp/document.pdf" />);

      const buttons = screen.getAllByRole("button");
      const textCloseButton = buttons.find(
        (btn) => btn.textContent?.trim() === "Close preview" && !btn.hasAttribute("aria-label"),
      );
      fireEvent.click(textCloseButton!);
      expect(mockPlaySound).toHaveBeenCalledWith("/sounds/cancel-1.mp3");
    });

    it("plays cancel sound when clicking blank area to close", () => {
      const onOpenChange = vi.fn();
      render(<FilePreviewDialog isOpen={true} onOpenChange={onOpenChange} filePath="/tmp/document.pdf" />);

      // The Dialog.Content element (the full-screen overlay behind the card)
      const contentArea = document.querySelector('[role="dialog"]') as HTMLElement;
      expect(contentArea).toBeInTheDocument();
      // Click the content area itself (target === currentTarget)
      fireEvent.click(contentArea);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(mockPlaySound).toHaveBeenCalledWith("/sounds/cancel-1.mp3");
    });

    it("fetches file info on open", () => {
      render(<FilePreviewDialog isOpen={true} onOpenChange={() => {}} filePath="/tmp/document.pdf" />);
      expect(mockInvoke).toHaveBeenCalledWith("get_file_info", { input: { file_path: "/tmp/document.pdf" } });
    });

    it("does not fetch file info when closed", () => {
      render(<FilePreviewDialog isOpen={false} onOpenChange={() => {}} filePath="/tmp/document.pdf" />);
      expect(mockInvoke).not.toHaveBeenCalled();
    });
  });
});
