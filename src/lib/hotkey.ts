import i18n from "../i18n";
import { detectOS } from "./detectOS";
import type { HotkeyTrigger, ShortcutBinding } from "./types";

export function defaultQaShortcut(): ShortcutBinding {
  return { primary: ";", modifiers: defaultAppShortcutModifiers() };
}

function defaultAppShortcutModifiers(): string[] {
  return currentPlatform().isMac ? ["cmd", "shift"] : ["ctrl", "shift"];
}

export function getHotkeyTriggerLabel(trigger: HotkeyTrigger | null | undefined): string {
  if (!trigger) return i18n.t("hotkey.fallback");
  return i18n.t(`hotkey.triggers.${trigger}`);
}

/** Format a ShortcutBinding into a readable label, e.g. "⌘⇧D" / "Ctrl+Shift+D". */
export function formatComboLabel(binding: ShortcutBinding): string {
  return formatComboLabelParts(binding).join(currentPlatform().isMac ? "" : "+");
}

/** Return the individual readable parts of a shortcut label (e.g. ["⌘", "⇧", "D"]). */
export function formatComboLabelParts(binding: ShortcutBinding): string[] {
  const parts: string[] = [];
  const platform = currentPlatform();

  // Fixed output order: Ctrl/Cmd → Alt/Option → Shift → Super
  const modifierOrder = ["cmd", "ctrl", "alt", "shift", "super"] as const;
  for (const tag of modifierOrder) {
    if (binding.modifiers.some((m) => m.toLowerCase() === tag)) {
      parts.push(modifierDisplayName(tag, platform));
    }
  }

  parts.push(formatPrimary(binding.primary, platform));
  return parts;
}

export function currentPlatform(): { isMac: boolean; isWindows: boolean } {
  const os = detectOS();
  return { isMac: os === "mac", isWindows: os === "win" };
}

function modifierDisplayName(tag: string, platform: { isMac: boolean; isWindows: boolean }): string {
  if (platform.isMac) {
    switch (tag) {
      case "cmd":
        return "\u2318";
      case "ctrl":
        return "\u2303";
      case "alt":
        return "\u2325";
      case "shift":
        return "\u21E7";
      case "super":
        return "\u2318";
    }
  } else {
    switch (tag) {
      case "cmd":
        return platform.isWindows ? "Ctrl" : "Super";
      case "ctrl":
        return "Ctrl";
      case "alt":
        return "Alt";
      case "shift":
        return "Shift";
      case "super":
        return platform.isWindows ? "Win" : "Super";
    }
  }
  return tag;
}

function formatPrimary(primary: string, platform: { isMac: boolean; isWindows: boolean }): string {
  const trimmed = primary.trim();
  if (!trimmed) return "?";
  // Single letters → uppercase
  if (trimmed.length === 1 && /[a-zA-Z]/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  // macOS symbols for common named keys
  const isMac = platform.isMac;
  if (isMac) {
    switch (trimmed.toLowerCase()) {
      case "space":
        return "\u2423";
      case "enter":
      case "return":
        return "\u21A9";
      case "tab":
        return "\u21E5";
      case "escape":
      case "esc":
        return "\u238B";
      case "backspace":
        return "\u232B";
      case "delete":
      case "del":
        return "\u2326";
      case "arrowup":
      case "up":
        return "\u2191";
      case "arrowdown":
      case "down":
        return "\u2193";
      case "arrowleft":
      case "left":
        return "\u2190";
      case "arrowright":
      case "right":
        return "\u2192";
    }
  }
  switch (trimmed.toLowerCase()) {
    case "rightoption":
      return isMac ? "Right ⌥" : "Right Alt";
    case "leftoption":
      return isMac ? "Left ⌥" : "Left Alt";
    case "rightcontrol":
      return isMac ? "Right ⌃" : "Right Ctrl";
    case "leftcontrol":
      return isMac ? "Left ⌃" : "Left Ctrl";
    case "rightcommand":
      return (
        isMac ? "Right ⌘"
        : platform.isWindows ? "Right Win"
        : "Right Super"
      );
    case "leftcommand":
      return (
        isMac ? "Left ⌘"
        : platform.isWindows ? "Left Win"
        : "Left Super"
      );
    case "fn":
      return "Fn";
    case "mediaplaypause":
      return "⏯ Media";
    case "shift":
      return isMac ? "⇧" : "Shift";
  }
  return trimmed;
}
