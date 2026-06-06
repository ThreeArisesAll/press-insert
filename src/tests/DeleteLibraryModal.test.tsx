import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";

const { mockPlaySound, mockGetLastPlayedSoundPath } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

import { DeleteLibraryModal } from "../components/modals/DeleteLibraryModal";

describe("DeleteLibraryModal", () => {
  it("renders when open", () => {
    render(
      <DeleteLibraryModal
        isOpen={true}
        onClose={() => {}}
        onDeleteLibrary={() => {}}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows library name in the warning text", () => {
    render(
      <DeleteLibraryModal
        isOpen={true}
        onClose={() => {}}
        onDeleteLibrary={() => {}}
        libraryId="lib-1"
        libraryName="My Library"
        contentCount={5}
      />,
    );

    expect(screen.getByText(/My Library/)).toBeInTheDocument();
  });

  it("calls onDeleteLibrary when confirmation name matches", () => {
    const onDeleteLibrary = vi.fn();
    render(
      <DeleteLibraryModal
        isOpen={true}
        onClose={() => {}}
        onDeleteLibrary={onDeleteLibrary}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "My Library" } });

    const deleteButton = screen.getByRole("button", { name: /delete|confirm/i });
    fireEvent.click(deleteButton);

    expect(onDeleteLibrary).toHaveBeenCalledWith("lib-1");
  });

  it("does not call onDeleteLibrary when confirmation name does not match", () => {
    const onDeleteLibrary = vi.fn();
    render(
      <DeleteLibraryModal
        isOpen={true}
        onClose={() => {}}
        onDeleteLibrary={onDeleteLibrary}
        libraryId="lib-1"
        libraryName="My Library"
      />,
    );

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Wrong Name" } });

    const deleteButton = screen.getByRole("button", { name: /delete|confirm/i });
    fireEvent.click(deleteButton);

    expect(onDeleteLibrary).not.toHaveBeenCalled();
  });

  it("shows cannot-delete dialog for clipboard history", () => {
    render(
      <DeleteLibraryModal
        isOpen={true}
        onClose={() => {}}
        onDeleteLibrary={() => {}}
        libraryId="clipboard"
        libraryName="Clipboard History"
        isClipboardHistory={true}
      />,
    );

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
