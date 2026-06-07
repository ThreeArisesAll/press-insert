import { asContentId, asLibraryId } from "../types";
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "./testUtils";

const { mockPlaySound, mockGetLastPlayedSoundPath, mockClearLibraryContents } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
  mockClearLibraryContents: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

vi.mock("../api", () => ({ clearLibraryContents: mockClearLibraryContents }));

import { ClearLibraryModal } from "../components/modals/ClearLibraryModal";

describe("ClearLibraryModal", () => {
  it("renders when open", () => {
    render(
      <ClearLibraryModal isOpen={true} onClose={() => {}} libraryId={asLibraryId(1)} libraryName="My Library" contentCount={5} />,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows library name in warning text", () => {
    render(
      <ClearLibraryModal isOpen={true} onClose={() => {}} libraryId={asLibraryId(1)} libraryName="My Library" contentCount={5} />,
    );

    expect(screen.getByText(/My Library/)).toBeInTheDocument();
  });

  it("shows content count in warning text", () => {
    render(
      <ClearLibraryModal isOpen={true} onClose={() => {}} libraryId={asLibraryId(1)} libraryName="My Library" contentCount={5} />,
    );

    expect(screen.getByText(/5/)).toBeInTheDocument();
  });

  it("calls clearLibraryContents and onSuccess on confirm", async () => {
    const onSuccess = vi.fn();
    render(
      <ClearLibraryModal
        isOpen={true}
        onClose={() => {}}
        libraryId={asLibraryId(1)}
        libraryName="My Library"
        contentCount={5}
        onSuccess={onSuccess}
      />,
    );

    const confirmButton = screen.getByRole("button", { name: /clear|confirm/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(mockClearLibraryContents).toHaveBeenCalledWith(1);
      expect(onSuccess).toHaveBeenCalled();
    });
  });
});
