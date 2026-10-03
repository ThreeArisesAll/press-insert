import { invokeOrMock } from "./_invoke";
import { defaultQaShortcut, formatComboLabel } from "../lib/hotkey";

export function getQaHotkeyLabel(): Promise<string> {
  return invokeOrMock("get_qa_hotkey_label", undefined, () => formatComboLabel(defaultQaShortcut()));
}

export function qaWindowDismiss(): Promise<void> {
  return invokeOrMock("qa_window_dismiss", undefined, () => undefined);
}

export function qaWindowPin(pinned: boolean): Promise<void> {
  return invokeOrMock("qa_window_pin", { pinned }, () => undefined);
}
