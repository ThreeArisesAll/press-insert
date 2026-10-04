import { invokeOrMock } from "./_invoke";
import type { ShortcutBinding } from "../lib/types";

export function validateShortcutBinding(binding: ShortcutBinding): Promise<void> {
  return invokeOrMock("validate_shortcut_binding", { binding }, () => undefined);
}

export function setShortcutRecordingActive(active: boolean): Promise<void> {
  return invokeOrMock("set_shortcut_recording_active", { active }, () => undefined);
}
