import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { playSound, getPlayCounter } from "../utils/sound";

// ---------------------------------------------------------------------------
// Helpers to control useUiPreferencesStore state from tests.
// ---------------------------------------------------------------------------
let mockSoundEnabled = true;

vi.mock("../store/useUiPreferencesStore", () => ({
  useUiPreferencesStore: { getState: () => ({ soundEnabled: mockSoundEnabled }) },
}));

// ---------------------------------------------------------------------------
// Mock Audio in happy-dom (not supported natively).
// The module-level audioCache in sound.ts persists across tests, so each test
// MUST use a unique path to avoid stale-mock aliasing in the cache.
// ---------------------------------------------------------------------------
let playMock: ReturnType<typeof vi.fn>;
let audioInstances: HTMLAudioElement[];
let pathCounter = 0;
function uniquePath(): string {
  pathCounter += 1;
  return `/sounds/test-${pathCounter}.mp3`;
}

beforeEach(() => {
  mockSoundEnabled = true;
  playMock = vi.fn().mockResolvedValue(undefined);
  audioInstances = [];

  vi.stubGlobal(
    "Audio",
    class {
      src: string;
      preload: string;
      currentTime: number;
      play: ReturnType<typeof vi.fn>;
      constructor(src?: string) {
        this.src = src ?? "";
        this.preload = "";
        this.currentTime = 0;
        this.play = playMock;
        audioInstances.push(this as unknown as HTMLAudioElement);
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("playSound", () => {
  it("does not create Audio when soundEnabled is false", () => {
    mockSoundEnabled = false;
    const path = uniquePath();

    playSound(path);

    expect(audioInstances).toHaveLength(0);
    expect(playMock).not.toHaveBeenCalled();
  });

  it("creates Audio and calls play() when soundEnabled is true", () => {
    const path = uniquePath();
    playSound(path);

    expect(audioInstances).toHaveLength(1);
    expect(audioInstances[0].src).toBe(path);
    expect(audioInstances[0].currentTime).toBe(0);
    expect(playMock).toHaveBeenCalledTimes(1);
  });

  it("resets currentTime to 0 on repeated calls with the same path", () => {
    const path = uniquePath();

    playSound(path);
    playSound(path);

    // Cache hit — same Audio instance reused
    expect(audioInstances).toHaveLength(1);
    expect(audioInstances[0].currentTime).toBe(0);
    expect(playMock).toHaveBeenCalledTimes(2);
  });

  it("silently swallows play() rejection", () => {
    playMock.mockRejectedValue(new Error("playback blocked"));

    expect(() => playSound(uniquePath())).not.toThrow();
    expect(playMock).toHaveBeenCalledTimes(1);
  });

  it("silently swallows errors thrown in the try block", () => {
    // Force getOrCreateAudio to throw by making Audio constructor fail
    vi.stubGlobal(
      "Audio",
      vi.fn(() => {
        throw new Error("Audio not supported");
      }),
    );

    expect(() => playSound(uniquePath())).not.toThrow();
  });

  it("getPlayCounter increments on each played sound", () => {
    const before = getPlayCounter();
    playSound(uniquePath());
    playSound(uniquePath());
    expect(getPlayCounter()).toBe(before + 2);
  });

  it("getPlayCounter does not increment when soundEnabled is false", () => {
    mockSoundEnabled = false;
    const before = getPlayCounter();
    playSound(uniquePath());
    expect(getPlayCounter()).toBe(before);
  });
});
