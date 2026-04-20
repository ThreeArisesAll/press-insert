import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CreateLibraryModal } from "../components/modals/CreateLibraryModal";
import { RenameLibraryModal } from "../components/modals/RenameLibraryModal";
import { DeleteLibraryModal } from "../components/modals/DeleteLibraryModal";
import { getClipboardMaxItems } from "../api/tauri";
import { openPurchasePage } from "../utils/externalLinks";

vi.mock("../api/tauri", () => ({
  getClipboardMaxItems: vi.fn(),
}));

vi.mock("../utils/externalLinks", () => ({
  openPurchasePage: vi.fn(),
}));

describe("Library modal shortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getClipboardMaxItems).mockResolvedValue(100);
    vi.mocked(openPurchasePage).mockResolvedValue();
  });

  it("creates a library with Ctrl+Enter when Create is enabled", async () => {
    const onClose = vi.fn();
    const onCreateLibrary = vi.fn().mockResolvedValue(undefined);

    render(
      <CreateLibraryModal isOpen onClose={onClose} onCreateLibrary={onCreateLibrary} />
    );

    fireEvent.change(screen.getByPlaceholderText("Enter library name..."), {
      target: { value: "  Project Alpha  " },
    });

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Create New Library" }), {
      key: "Enter",
      ctrlKey: true,
    });

    await waitFor(() => {
      expect(onCreateLibrary).toHaveBeenCalledWith("Project Alpha");
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opens the upgrade action with Ctrl+Enter when the limit prompt is shown", async () => {
    const onClose = vi.fn();

    render(
      <CreateLibraryModal
        isOpen
        onClose={onClose}
        onCreateLibrary={vi.fn()}
        customLibraryCount={1}
        isPremiumUser={false}
        maxFreeLibraries={1}
      />
    );

    await screen.findByText(/You have reached the free plan limit/);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Create New Library" }), {
      key: "Enter",
      ctrlKey: true,
    });

    await waitFor(() => {
      expect(openPurchasePage).toHaveBeenCalledTimes(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renames a library with Ctrl+Enter when Save is enabled", () => {
    const onClose = vi.fn();
    const onRenameLibrary = vi.fn();

    render(
      <RenameLibraryModal
        isOpen
        onClose={onClose}
        onRenameLibrary={onRenameLibrary}
        libraryId="42"
        libraryName="Current Name"
      />
    );

    fireEvent.change(screen.getByPlaceholderText("Enter new name..."), {
      target: { value: "Renamed Library" },
    });

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Rename Library" }), {
      key: "Enter",
      ctrlKey: true,
    });

    expect(onRenameLibrary).toHaveBeenCalledWith("42", "Renamed Library");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("deletes a library with Ctrl+Enter when the confirmation name matches", () => {
    const onClose = vi.fn();
    const onDeleteLibrary = vi.fn();

    render(
      <DeleteLibraryModal
        isOpen
        onClose={onClose}
        onDeleteLibrary={onDeleteLibrary}
        libraryId="9"
        libraryName="Danger Zone"
        contentCount={3}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Enter "Danger Zone"'), {
      target: { value: "Danger Zone" },
    });

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete Library" }), {
      key: "Enter",
      ctrlKey: true,
    });

    expect(onDeleteLibrary).toHaveBeenCalledWith("9");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
