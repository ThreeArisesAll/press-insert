import { describe, it, expect } from "vitest";
import { recordStartCueTones } from "../lib/audioCue";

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
});
