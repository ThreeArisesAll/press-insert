import { beforeEach, describe, expect, it, vi } from "vitest";
import { useNotificationStore } from "../store";
import { handleClipboardRestoreFailed } from "../AppInitializer";

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn() }));

vi.mock("../utils/sound", () => ({ playSound }));

describe("clipboard restore failure feedback", () => {
  beforeEach(() => {
    useNotificationStore.getState().clear();
    playSound.mockClear();
  });

  it("surfaces cancellation cleanup failures as an error notification", () => {
    handleClipboardRestoreFailed("Original clipboard could not be restored");

    expect(useNotificationStore.getState().notifications).toEqual([
      expect.objectContaining({ message: "Original clipboard could not be restored", type: "error" }),
    ]);
    expect(playSound).toHaveBeenCalledWith("/sounds/cancel-2.mp3");
  });
});
