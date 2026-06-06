import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "./testUtils";

const { mockPlaySound, mockGetLastPlayedSoundPath, mockGetClipboardMaxItems } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
  mockGetClipboardMaxItems: vi.fn().mockResolvedValue(100),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

vi.mock("../api/tauri", () => ({ getClipboardMaxItems: mockGetClipboardMaxItems }));

import { CreateLibraryModal } from "../components/modals/CreateLibraryModal";

describe("CreateLibraryModal", () => {
  it("renders when open", () => {
    render(<CreateLibraryModal isOpen={true} onClose={() => {}} onCreateLibrary={() => {}} />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows text input for library name", () => {
    render(<CreateLibraryModal isOpen={true} onClose={() => {}} onCreateLibrary={() => {}} />);

    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("calls onCreateLibrary with the entered name", async () => {
    const onCreateLibrary = vi.fn().mockResolvedValue(undefined);
    render(<CreateLibraryModal isOpen={true} onClose={() => {}} onCreateLibrary={onCreateLibrary} />);

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "My Library" } });

    const createButton = screen.getByRole("button", { name: /create/i });
    fireEvent.click(createButton);

    await waitFor(() => {
      expect(onCreateLibrary).toHaveBeenCalledWith("My Library");
    });
  });

  it("shows upgrade prompt when free user has reached limit", () => {
    render(
      <CreateLibraryModal
        isOpen={true}
        onClose={() => {}}
        onCreateLibrary={() => {}}
        customLibraryCount={1}
        isProUser={false}
        maxFreeLibraries={1}
      />,
    );

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("does not show upgrade prompt for pro users", () => {
    render(
      <CreateLibraryModal
        isOpen={true}
        onClose={() => {}}
        onCreateLibrary={() => {}}
        customLibraryCount={5}
        isProUser={true}
        maxFreeLibraries={1}
      />,
    );

    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });
});
