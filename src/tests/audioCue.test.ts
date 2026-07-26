import { afterEach, describe, it, expect, vi } from "vitest";
import { playRecordStartCue, recordStartCueTones } from "../lib/audioCue";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("audioCue", () => {
  it("recordStartCueTones returns a valid two-tone chime", () => {
    const tones = recordStartCueTones();
    expect(tones.length).toBe(2);
    expect(tones.every((t) => t.freq > 0 && t.durationMs > 0)).toBe(true);
    // Exponential ramp requires peak gain strictly positive
    expect(tones.every((t) => t.peakGain > 0 && t.peakGain <= 1)).toBe(true);
    // Second tone rises in pitch (minor third) for a "ding-dong" feel
    expect(tones[1].freq).greaterThan(tones[0].freq);
    // Overlap: second tone starts before first ends
    expect(tones[1].startMs).lessThan(tones[0].startMs + tones[0].durationMs);
  });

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
