import { invokeOrMock } from "./_invoke";
import type { HotkeyCapability, HotkeyStatus, MicrophoneDevice, WindowsImeStatus } from "../lib/types";
import { mockHotkeyCapability, mockHotkeyStatus, mockMicrophoneDevices, mockWindowsImeStatus } from "./_mocks";

export interface NetworkCheckResult {
  online: boolean;
  latencyMs: number | null;
}

export interface VideoExtensionConfig {
  canonical: string[];
  playable: string[];
}

export function getHotkeyStatus(): Promise<HotkeyStatus> {
  return invokeOrMock("get_hotkey_status", undefined, () => mockHotkeyStatus);
}

export function getHotkeyCapability(): Promise<HotkeyCapability> {
  return invokeOrMock("get_hotkey_capability", undefined, () => mockHotkeyCapability);
}

export function getWindowsImeStatus(): Promise<WindowsImeStatus> {
  return invokeOrMock("get_windows_ime_status", undefined, () => mockWindowsImeStatus);
}

export function checkNetwork(): Promise<NetworkCheckResult> {
  return invokeOrMock<NetworkCheckResult>("check_network", undefined, () => ({ online: true, latencyMs: 42 }));
}

export function listMicrophoneDevices(): Promise<MicrophoneDevice[]> {
  return invokeOrMock("list_microphone_devices", undefined, () => mockMicrophoneDevices);
}

export function startMicrophoneLevelMonitor(deviceName: string): Promise<void> {
  return invokeOrMock("start_microphone_level_monitor", { deviceName }, () => undefined);
}

export function stopMicrophoneLevelMonitor(): Promise<void> {
  return invokeOrMock("stop_microphone_level_monitor", undefined, () => undefined);
}

export function getVideoExtensionConfig(): Promise<VideoExtensionConfig> {
  return invokeOrMock("get_video_extension_config", undefined, () => ({ canonical: [], playable: [] }));
}
