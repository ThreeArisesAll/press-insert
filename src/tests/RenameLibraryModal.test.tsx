import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";

const { mockPlaySound, mockGetLastPlayedSoundPath } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

import { RenameLibraryModal } from "../components/modals/RenameLibraryModal";

describe("RenameLibraryModal", () => {
  it("renders when open", () => {
    render(
      <RenameLibraryModal
        isOpen={true}
        onClose={() => {}}
        onRenameLibrary={() => {}}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows current library name in the input", () => {
    render(
      <RenameLibraryModal
        isOpen={true}
        onClose={() => {}}
        onRenameLibrary={() => {}}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("My Library");
  });

  it("calls onRenameLibrary with libraryId and new name", () => {
    const onRenameLibrary = vi.fn();
    render(
      <RenameLibraryModal
        isOpen={true}
        onClose={() => {}}
        onRenameLibrary={onRenameLibrary}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Renamed Library" } });

    const saveButton = screen.getByRole("button", { name: /save/i });
    fireEvent.click(saveButton);

    expect(onRenameLibrary).toHaveBeenCalledWith("lib-1", "Renamed Library");
  });

  it("disables save when name is unchanged", () => {
    render(
      <RenameLibraryModal
        isOpen={true}
        onClose={() => {}}
        onRenameLibrary={() => {}}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    const saveButton = screen.getByRole("button", { name: /save/i });
    expect(saveButton).toBeDisabled();
  });

  it("disables save when name is empty", () => {
    render(
      <RenameLibraryModal
        isOpen={true}
        onClose={() => {}}
        onRenameLibrary={() => {}}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "   " } });

    const saveButton = screen.getByRole("button", { name: /save/i });
    expect(saveButton).toBeDisabled();
  });
});
