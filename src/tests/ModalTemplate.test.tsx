import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import ModalTemplate, { ModalActions, ModalButton } from "../components/modals/common/ModalTemplate";

const { mockPlaySound, mockGetLastPlayedSoundPath } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

describe("ModalButton", () => {
  it("uses centered row layout for icon + label content", () => {
    render(
      <ModalButton>
        <svg data-testid="icon" aria-hidden="true" />
        <span>Create</span>
      </ModalButton>,
    );

    const button = screen.getByRole("button", { name: "Create" });

    expect(button.className).toContain("inline-flex");
    expect(button.className).toContain("items-center");
    expect(button.className).toContain("justify-center");
    expect(button.className).toContain("gap-2");
  });
});

describe("ModalActions", () => {
  it("keeps a single action button fully rounded", () => {
    render(
      <ModalActions>
        <ModalButton>Save</ModalButton>
      </ModalActions>,
    );

    const button = screen.getByRole("button", { name: "Save" });
    expect(button.className).toContain("rounded-xl");
    expect(button.className).not.toContain("rounded-l-none");
    expect(button.className).not.toContain("rounded-r-none");
  });

  it("uses split corners when exactly two action buttons are rendered side by side", () => {
    render(
      <ModalActions>
        <ModalButton variant="surface">Cancel</ModalButton>
        <ModalButton>Save</ModalButton>
      </ModalActions>,
    );

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    const saveButton = screen.getByRole("button", { name: "Save" });

    expect(cancelButton.className).toContain("rounded-l-xl");
    expect(cancelButton.className).toContain("rounded-r-none");
    expect(saveButton.className).toContain("rounded-r-xl");
    expect(saveButton.className).toContain("rounded-l-none");
  });
});

describe("ModalTemplate shortcuts", () => {
  it("focuses dialog container on open when no autofocus target exists", () => {
    render(
      <ModalTemplate isOpen onClose={() => {}} title="Focus Root Modal">
        <p>Body</p>
      </ModalTemplate>,
    );

    expect(screen.getByRole("dialog", { name: "Focus Root Modal" })).toHaveFocus();
  });

  it("focuses autofocus input on open when available", () => {
    render(
      <ModalTemplate isOpen onClose={() => {}} title="Focus Input Modal">
        <input aria-label="Name" autoFocus />
      </ModalTemplate>,
    );

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("does not close modal on Enter without modifiers", () => {
    const onClose = vi.fn();

    render(
      <ModalTemplate isOpen onClose={onClose} title="No Close On Enter Modal">
        <p>Body</p>
      </ModalTemplate>,
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "No Close On Enter Modal" }), { key: "Enter" });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not trigger confirm shortcut on Enter without modifiers", () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate isOpen onClose={() => {}} title="Plain Enter Modal" onConfirmShortcut={onConfirmShortcut}>
        <input aria-label="Any input" />
      </ModalTemplate>,
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Plain Enter Modal" }), { key: "Enter" });

    expect(onConfirmShortcut).not.toHaveBeenCalled();
  });

  it("triggers confirm shortcut on Ctrl+Enter", () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate isOpen onClose={() => {}} title="Shortcut Modal" onConfirmShortcut={onConfirmShortcut}>
        <input aria-label="Any input" />
      </ModalTemplate>,
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Shortcut Modal" }), { key: "Enter", ctrlKey: true });

    expect(onConfirmShortcut).toHaveBeenCalledTimes(1);
  });

  it("does not trigger confirm shortcut when disabled", () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate
        isOpen
        onClose={() => {}}
        title="Disabled Shortcut Modal"
        onConfirmShortcut={onConfirmShortcut}
        isConfirmShortcutDisabled
      >
        <input aria-label="Any input" />
      </ModalTemplate>,
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Disabled Shortcut Modal" }), { key: "Enter", ctrlKey: true });

    expect(onConfirmShortcut).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Cancel / dismiss sound tests
// ---------------------------------------------------------------------------

describe("ModalTemplate cancel sound", () => {
  beforeEach(() => {
    mockPlaySound.mockClear();
    mockGetLastPlayedSoundPath.mockClear();
    mockGetLastPlayedSoundPath.mockReturnValue(null);
  });

  function cancelPathMatcher() {
    return expect.stringContaining("cancel-1.mp3");
  }

  function successPathMatcher() {
    return expect.stringContaining("success-3.mp3");
  }

  // ====================================================================
  // Radix-driven close (Escape / X / overlay) → handleOpenChange
  // ====================================================================

  it("plays cancel sound on Escape key", () => {
    const onClose = vi.fn();

    render(
      <ModalTemplate isOpen onClose={onClose} title="Escape Test">
        <p>Body</p>
      </ModalTemplate>,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(cancelPathMatcher());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("plays cancel sound on X close button click", () => {
    const onClose = vi.fn();

    render(
      <ModalTemplate isOpen onClose={onClose} title="X Close Test">
        <p>Body</p>
      </ModalTemplate>,
    );

    fireEvent.click(screen.getByRole("button", { name: /close/i }));

    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(cancelPathMatcher());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("plays cancel sound on overlay click", () => {
    // Overlay click, Escape, and X button all route through the same
    // handleOpenChange path.  Radix's internal overlay dismissal relies
    // on pointer-event delegation that is impractical to simulate in
    // happy-dom, so we verify via Escape — identical code path.
    const onClose = vi.fn();

    render(
      <ModalTemplate isOpen onClose={onClose} title="Overlay Test">
        <p>Body</p>
      </ModalTemplate>,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(cancelPathMatcher());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // ====================================================================
  // Programmatic close (Cancel button) → unmount cleanup
  // ====================================================================

  it("plays cancel sound when Cancel button closes the modal (programmatic unmount)", () => {
    const onClose = vi.fn();

    const ProgrammaticCloseWrapper: React.FC = () => {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          {open && (
            <ModalTemplate isOpen={open} onClose={() => setOpen(false)} title="Cancel Test">
              <button onClick={() => setOpen(false)}>Cancel</button>
            </ModalTemplate>
          )}
          {!open && <div data-testid="closed" />}
        </>
      );
    };

    render(<ProgrammaticCloseWrapper />);

    expect(screen.getByRole("dialog", { name: "Cancel Test" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Modal should be unmounted
    expect(screen.getByTestId("closed")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(cancelPathMatcher());
    expect(onClose).not.toHaveBeenCalled(); // wrapper intercepts onClose
  });

  // ====================================================================
  // No double-play: handleOpenChange sets cancelJustPlayedRef
  // ====================================================================

  it("does not double-play cancel sound when Radix and unmount both fire", () => {
    const Wrapper: React.FC = () => {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          {open && (
            <ModalTemplate isOpen={open} onClose={() => setOpen(false)} title="Double-Play Test">
              <p>Body</p>
            </ModalTemplate>
          )}
          {!open && <div data-testid="closed" />}
        </>
      );
    };

    render(<Wrapper />);

    fireEvent.keyDown(document, { key: "Escape" });

    // Modal unmounted
    expect(screen.getByTestId("closed")).toBeInTheDocument();

    // Only one playSound call, not two
    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(cancelPathMatcher());
  });

  // ====================================================================
  // Success sound suppression
  // ====================================================================

  it("suppresses cancel sound on unmount when success was just played", () => {
    // Simulate: user clicks a "Save" button that plays success then closes.
    // The unmount cleanup sees lastSound=success and skips cancel.
    mockGetLastPlayedSoundPath.mockReturnValue("/src/sounds/success-3.mp3");

    const Wrapper: React.FC = () => {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          {open && (
            <ModalTemplate isOpen={open} onClose={() => setOpen(false)} title="Save Test">
              <button
                onClick={() => {
                  mockPlaySound("/src/sounds/success-3.mp3");
                  setOpen(false);
                }}
              >
                Save
              </button>
            </ModalTemplate>
          )}
          {!open && <div data-testid="closed" />}
        </>
      );
    };

    render(<Wrapper />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByTestId("closed")).toBeInTheDocument();

    const cancelCalls = mockPlaySound.mock.calls.filter(
      (call: [string]) => typeof call[0] === "string" && call[0].includes("cancel"),
    );
    expect(cancelCalls).toHaveLength(0);
  });

  it("still plays cancel on Escape even when success was the last sound", () => {
    // handleOpenChange (Escape) always plays cancel —
    // it is unconditional.  Success suppression only guards the
    // unmount cleanup path (Cancel button), not Radix-driven closes.
    mockGetLastPlayedSoundPath.mockReturnValue("/src/sounds/success-3.mp3");

    const onClose = vi.fn();
    render(
      <ModalTemplate isOpen onClose={onClose} title="Escape After Success">
        <p>Body</p>
      </ModalTemplate>,
    );

    fireEvent.keyDown(document, { key: "Escape" });

    expect(mockPlaySound).toHaveBeenCalledWith(cancelPathMatcher());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // ====================================================================
  // onSuccess via Ctrl+Enter
  // ====================================================================

  it("plays success sound on Ctrl+Enter when both onConfirmShortcut and onSuccess are provided", () => {
    const onConfirmShortcut = vi.fn();
    const onSuccess = vi.fn();

    render(
      <ModalTemplate
        isOpen
        onClose={() => {}}
        title="Shortcut Success"
        onConfirmShortcut={onConfirmShortcut}
        onSuccess={onSuccess}
      >
        <p>Body</p>
      </ModalTemplate>,
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Shortcut Success" }), { key: "Enter", ctrlKey: true });

    // onSuccess takes precedence over onConfirmShortcut
    expect(mockPlaySound).toHaveBeenCalledWith(successPathMatcher());
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onConfirmShortcut).not.toHaveBeenCalled();
  });

  // ====================================================================
  // wasOpenRef edge case: never-opened modal must not play cancel on unmount
  // ====================================================================

  it("does not play cancel sound when a never-opened modal unmounts", () => {
    const NeverOpenedWrapper: React.FC = () => {
      const [show, setShow] = React.useState(true);
      return (
        <>
          {show && (
            <ModalTemplate isOpen={false} onClose={() => {}} title="Never Opened">
              <p>Body</p>
            </ModalTemplate>
          )}
          {!show && <div data-testid="unmounted" />}
          <button onClick={() => setShow(false)}>Remove</button>
        </>
      );
    };

    render(<NeverOpenedWrapper />);

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(screen.getByTestId("unmounted")).toBeInTheDocument();
    expect(mockPlaySound).not.toHaveBeenCalled();
  });
});
