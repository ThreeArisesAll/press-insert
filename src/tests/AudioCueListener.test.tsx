import { act, render, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_RECORDING_AUDIO_CUE_REQUESTED } from "../constants/tauriEvents";

const mocks = vi.hoisted(() => ({ listen: vi.fn(), playRecordStartCue: vi.fn() }));

vi.mock("../api", () => ({ isTauri: true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mocks.listen(...args) }));
vi.mock("../lib/audioCue", () => ({ playRecordStartCue: () => mocks.playRecordStartCue() }));

describe("AudioCueListener", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("plays the cue when the backend requests it before recording", async () => {
    let listener: (() => void) | undefined;
    mocks.listen.mockImplementation(async (eventName: string, callback: () => void) => {
      expect(eventName).toBe(EVENT_RECORDING_AUDIO_CUE_REQUESTED);
      listener = callback;
      return vi.fn();
    });

    const { AudioCueListener } = await import("../components/AudioCue");
    render(<AudioCueListener />);
    await waitFor(() => expect(listener).toBeDefined());

    act(() => listener?.());

    expect(mocks.playRecordStartCue).toHaveBeenCalledTimes(1);
  });
});
