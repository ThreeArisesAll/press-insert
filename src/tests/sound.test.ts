import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getOrCreateAudio, playSound } from "../utils/sound";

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

describe("getOrCreateAudio", () => {
  it("creates a new Audio element on first call", () => {
    const path = uniquePath();
    const audio = getOrCreateAudio(path);

    expect(audio).toBeDefined();
    expect(audio.src).toBe(path);
    expect(audio.preload).toBe("auto");
    expect(audioInstances).toHaveLength(1);
  });

  it("returns the cached Audio element and does not create a new one on subsequent calls with the same path", () => {
    const path = uniquePath();

    const first = getOrCreateAudio(path);
    const second = getOrCreateAudio(path);

    expect(second).toBe(first);
    // Only one Audio instance created because the second call hit the cache
    expect(audioInstances).toHaveLength(1);
  });

  it("creates separate Audio instances for different paths", () => {
    const a = getOrCreateAudio(uniquePath());
    const b = getOrCreateAudio(uniquePath());

    expect(a).not.toBe(b);
    expect(audioInstances).toHaveLength(2);
  });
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
});
