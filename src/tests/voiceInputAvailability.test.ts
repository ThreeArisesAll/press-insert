import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelDictation,
  checkMicrophonePermission,
  getSupportedLanguageVariants,
  listHistory,
  listMicrophoneDevices,
  listStylePacks,
  openSystemSettings,
  qaWindowDismiss,
  requestMicrophonePermission,
  setCredential,
  startMicrophoneLevelMonitor,
  stopDictation,
  validateProviderCredentials,
} from "../api";
import { VOICE_INPUT_UNAVAILABLE_MESSAGE } from "../lib/voiceInputAvailability";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));
vi.mock("../utils/tauriEnvironment", () => ({ checkTauriInternals: () => true }));

describe("voice input availability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects voice commands before invoke", async () => {
    const calls = [
      stopDictation(),
      cancelDictation(),
      listHistory(),
      listMicrophoneDevices(),
      startMicrophoneLevelMonitor("Mic"),
      checkMicrophonePermission(),
      requestMicrophonePermission(),
      validateProviderCredentials("asr"),
      qaWindowDismiss(),
      listStylePacks(),
      setCredential("asr.api_key", "secret", "whisper"),
      getSupportedLanguageVariants(),
      openSystemSettings("microphone"),
    ];

    await expect(Promise.all(calls)).rejects.toThrow(VOICE_INPUT_UNAVAILABLE_MESSAGE);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("still opens accessibility settings", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);
    await openSystemSettings("accessibility");
    expect(mockInvoke).toHaveBeenCalledWith("open_system_settings", { pane: "accessibility" });
  });
});
