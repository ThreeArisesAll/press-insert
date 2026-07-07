/**
 * Regression tests for ModalTemplate close-sound suppression.
 *
 * The suppression is driven by an explicit `useModalSuccess()` call from
 * the modal's save handler, not by global sound-state inference. This means:
 *   - A stale success played elsewhere in the app does NOT silence a close.
 *   - Only an explicit `markSuccess()` before close suppresses the cancel sound.
 */
import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent, screen } from "./testUtils";
import { ModalTemplate, useModalSuccess } from "../components/modals/common/ModalTemplate";

// --- Mock ../utils/sound with a self-contained counter + path tracker -------
const { playLog } = vi.hoisted(() => ({ playLog: [] as string[] }));

vi.mock("../utils/sound", () => ({
  playSound: (path: string) => {
    playLog.push(path);
  },
}));

import { playSound } from "../utils/sound";

/** A test harness that renders a modal with a button that plays success + marks success. */
function TestModal({ onClose, useMarkSuccess }: { onClose: () => void; useMarkSuccess: boolean }) {
  const { markSuccess, successRef } = useModalSuccess();
  const handleSave = () => {
    playSound("/sounds/success-3.mp3");
    if (useMarkSuccess) markSuccess();
    onClose();
  };
  return (
    <ModalTemplate
      isOpen={true}
      onClose={onClose}
      successRef={successRef}
      title="t"
      closeAriaLabel="close-test"
      footer={null}
    >
      <button type="button" onClick={handleSave} data-testid="save-btn">
        save
      </button>
    </ModalTemplate>
  );
}

function resetMock() {
  playLog.length = 0;
}

beforeEach(() => {
  resetMock();
});

afterEach(() => {
  cleanup();
});

describe("ModalTemplate close-sound suppression (explicit markSuccess)", () => {
  it("plays cancel on close even when a stale success played earlier in the session", () => {
    // Prior app activity played a success sound — must NOT silence later closes.
    playSound("/sounds/success-3.mp3");

    const onClose = vi.fn();
    render(<TestModal onClose={onClose} useMarkSuccess={false} />);

    // Close via the X button (Radix onOpenChange path).
    fireEvent.click(screen.getByLabelText("close-test"));

    expect(playLog).toContain("/sounds/cancel-1.mp3");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("suppresses cancel when markSuccess is called before close (save path)", () => {
    const onClose = vi.fn();
    render(<TestModal onClose={onClose} useMarkSuccess={true} />);

    // Click the save button — plays success + marks success + closes.
    fireEvent.click(screen.getByTestId("save-btn"));

    // Success played, cancel suppressed.
    expect(playLog).toContain("/sounds/success-3.mp3");
    expect(playLog).not.toContain("/sounds/cancel-1.mp3");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("plays cancel on unmount when no markSuccess was called", () => {
    const { unmount } = render(
      <ModalTemplate isOpen={true} onClose={vi.fn()} title="t" closeAriaLabel="close-test" footer={null}>
        body
      </ModalTemplate>,
    );

    unmount();

    expect(playLog).toContain("/sounds/cancel-1.mp3");
  });

  it("does NOT suppress cancel when a success played during open but markSuccess was not called", () => {
    // This is the key correctness property: playing success alone is not enough.
    // Only an explicit markSuccess() suppresses the cancel sound.
    const onClose = vi.fn();
    render(<TestModal onClose={onClose} useMarkSuccess={false} />);

    // Stale success from somewhere else during the modal's lifetime.
    playSound("/sounds/success-3.mp3");

    // Now close via X button — cancel should still play because markSuccess wasn't called.
    fireEvent.click(screen.getByLabelText("close-test"));

    expect(playLog).toContain("/sounds/cancel-1.mp3");
  });
});
