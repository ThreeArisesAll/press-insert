import { afterEach, describe, it, expect, vi } from "vitest";
import { playRecordStartCue } from "../lib/audioCue";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("audioCue", () => {
  it("resumes a suspended AudioContext before scheduling the cue", async () => {
    const frequency = { setValueAtTime: vi.fn() };
    const gainParam = {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    };
    const gainNode = { gain: gainParam, connect: vi.fn(), disconnect: vi.fn() };
    const oscillator = {
      type: "sine",
      frequency,
      connect: vi.fn(() => gainNode),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null,
    };
    const context = {
      state: "suspended",
      currentTime: 0,
      destination: {},
      resume: vi.fn().mockResolvedValue(undefined),
      createOscillator: vi.fn(() => ({ ...oscillator })),
      createGain: vi.fn(() => ({ ...gainNode, gain: { ...gainParam } })),
    };
    vi.stubGlobal("AudioContext", function AudioContextMock() {
      return context;
    });

    playRecordStartCue();
    await vi.waitFor(() => expect(context.createOscillator).toHaveBeenCalledTimes(2));

    expect(context.resume).toHaveBeenCalledTimes(1);
  });
});
