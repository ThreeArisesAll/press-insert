import { describe, it, expect } from "vitest";
import { cueTotalDurationMs, recordStartCueTones, shouldPlayDeferredCue, type CueTone } from "../lib/audioCue";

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

  it("cueTotalDurationMs calculates correct total duration", () => {
    const flat: CueTone[] = [
      { freq: 440, startMs: 0, durationMs: 100, peakGain: 0.2 },
      { freq: 880, startMs: 90, durationMs: 170, peakGain: 0.2 },
    ];
    expect(cueTotalDurationMs(flat)).toBe(260);
    expect(cueTotalDurationMs([])).toBe(0);
    expect(cueTotalDurationMs(recordStartCueTones())).greaterThan(0);
  });

  it("shouldPlayDeferredCue handles superseded, stopped, and late conditions", () => {
    // Superseded — do not play
    expect(
      shouldPlayDeferredCue({ superseded: true, stoppedWhileWaiting: false, elapsedMs: 10, lateThresholdMs: 400 }),
    ).toBe(false);

    // Not interrupted — play normally
    expect(
      shouldPlayDeferredCue({ superseded: false, stoppedWhileWaiting: false, elapsedMs: 5000, lateThresholdMs: 400 }),
    ).toBe(true);

    // Quick recording: stopped but within threshold — still play
    expect(
      shouldPlayDeferredCue({ superseded: false, stoppedWhileWaiting: true, elapsedMs: 120, lateThresholdMs: 400 }),
    ).toBe(true);

    // Genuinely late — drop
    expect(
      shouldPlayDeferredCue({ superseded: false, stoppedWhileWaiting: true, elapsedMs: 800, lateThresholdMs: 400 }),
    ).toBe(false);

    // Exactly at threshold — still play (not late)
    expect(
      shouldPlayDeferredCue({ superseded: false, stoppedWhileWaiting: true, elapsedMs: 400, lateThresholdMs: 400 }),
    ).toBe(true);
  });
});
