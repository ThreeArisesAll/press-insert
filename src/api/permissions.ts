import { rejectVoiceInput } from "../lib/voiceInputAvailability";
import { invokeOrMock } from "./_invoke";
import type { PermissionStatus } from "../lib/types";

export function checkAccessibilityPermission(): Promise<PermissionStatus> {
  return invokeOrMock("check_accessibility_permission", undefined, () => "granted" as const);
}

export function requestAccessibilityPermission(): Promise<PermissionStatus> {
  return invokeOrMock("request_accessibility_permission", undefined, () => "granted" as const);
}

export function checkMicrophonePermission(): Promise<PermissionStatus> {
  return invokeOrMock("check_microphone_permission", undefined, () => "granted" as const);
}

export function requestMicrophonePermission(): Promise<PermissionStatus> {
  return invokeOrMock("request_microphone_permission", undefined, () => "granted" as const);
}

export function openSystemSettings(pane: "accessibility" | "microphone"): Promise<void> {
  if (pane === "microphone") return rejectVoiceInput();
  return invokeOrMock("open_system_settings", { pane }, () => undefined);
}
