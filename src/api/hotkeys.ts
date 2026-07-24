import { invokeOrMock } from "./_invoke";
import type { ComboBinding, ShortcutBinding } from "../lib/types";

export function validateShortcutBinding(binding: ShortcutBinding): Promise<void> {
  return invokeOrMock("validate_shortcut_binding", { binding }, () => undefined);
}

export function setDictationHotkey(binding: ShortcutBinding): Promise<void> {
  return invokeOrMock("set_dictation_hotkey", { binding }, () => undefined);
}

export function setTranslationHotkey(binding: ShortcutBinding): Promise<void> {
  return invokeOrMock("set_translation_hotkey", { binding }, () => undefined);
}

export function validateComboHotkey(binding: ComboBinding): Promise<void> {
  return invokeOrMock("validate_combo_hotkey", { binding }, () => undefined);
}

export function setComboHotkey(binding: ComboBinding): Promise<void> {
  return invokeOrMock("set_combo_hotkey", { binding }, () => undefined);
}

export function setShortcutRecordingActive(active: boolean): Promise<void> {
  return invokeOrMock("set_shortcut_recording_active", { active }, () => undefined);
}
