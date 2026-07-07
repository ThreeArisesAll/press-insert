/**
 * Regression tests for ModalTemplate close-sound suppression.
 *
 * Bug: closing a modal was silent whenever a success sound had played anywhere
 * in the app earlier in the session. The suppression checked a stale global
 * `lastPlayedSoundPath` shared across the whole app, so any prior success
 * (quick insert, star toggle, content creation, ...) falsely silenced every
 * subsequent modal close.
 *
 * Fix: snapshot the play counter when the modal opens and only suppress the
 * cancel sound when a success was played during THIS modal's open lifetime.
 */
import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent, screen } from "./testUtils";
import { ModalTemplate } from "../components/modals/common/ModalTemplate";

// --- Mock ../utils/sound with a self-contained counter + path tracker -------
const { playLog, state } = vi.hoisted(() => ({
  playLog: [] as string[],
  state: { counter: 0, lastPath: null as string | null },
}));

vi.mock("../utils/sound", () => ({
  playSound: (path: string) => {
    playLog.push(path);
    state.counter += 1;
    state.lastPath = path;
  },
  getLastPlayedSoundPath: () => state.lastPath,
  getPlayCounter: () => state.counter,
}));

// Re-import playSound AFTER the mock so the test can drive stale/own sounds
// through the same mocked state the component reads.
import { playSound } from "../utils/sound";

function resetMock() {
  playLog.length = 0;
  state.counter = 0;
  state.lastPath = null;
}

beforeEach(() => {
  resetMock();
});

afterEach(() => {
  cleanup();
});

describe("ModalTemplate close-sound suppression", () => {
  it("plays cancel on close even when a stale success played earlier in the session", () => {
    // Prior app activity played a success sound — this used to poison the
    // global and silence later closes.
    playSound("/sounds/success-3.mp3");

    const { unmount } = render(
      <ModalTemplate isOpen={true} onClose={vi.fn()} title="t" closeAriaLabel="close-test">
        body
      </ModalTemplate>,
    );

    // Closing by unmounting mirrors ModalManager dropping the modal after a
    // store-driven close (e.g. the Cancel button calls onClose directly).
    unmount();

    expect(playLog).toContain("/sounds/cancel-1.mp3");
  });

  it("suppresses cancel when a success played during the modal's own lifetime (save)", () => {
    const { unmount } = render(
      <ModalTemplate isOpen={true} onClose={vi.fn()} title="t" closeAriaLabel="close-test">
        body
      </ModalTemplate>,
    );

    // The modal's own save action plays success while open.
    playSound("/sounds/success-3.mp3");

    unmount();

    // Success already played — close must not double up with a cancel sound.
    expect(playLog).not.toContain("/sounds/cancel-1.mp3");
    expect(playLog).toContain("/sounds/success-3.mp3");
  });

  it("plays cancel via the X button (Radix onOpenChange) after a stale success", () => {
    playSound("/sounds/success-3.mp3");

    const onClose = vi.fn();
    render(
      <ModalTemplate isOpen={true} onClose={onClose} title="t" closeAriaLabel="close-test">
        body
      </ModalTemplate>,
    );

    fireEvent.click(screen.getByLabelText("close-test"));

    expect(playLog).toContain("/sounds/cancel-1.mp3");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
