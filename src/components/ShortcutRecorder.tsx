import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { currentPlatform, formatComboLabel } from "../lib/hotkey";
import { setShortcutRecordingActive, validateShortcutBinding } from "../lib/ipc";
import type { ShortcutBinding } from "../lib/types";

// Module-level recording counter: used by ModalTemplate and other parent components to query
// whether any ShortcutRecorder is currently recording, so they can prevent ESC from closing
// the modal in onEscapeKeyDown.
let activeRecordingCount = 0;
export function isAnyShortcutRecording(): boolean {
  return activeRecordingCount > 0;
}

export function ShortcutRecorder({
  value,
  onSave,
  alignRecordButton = false,
  disabled = false,
  onDisable,
  disableLabel,
  comboOnly = false,
}: {
  value: ShortcutBinding;
  onSave: (binding: ShortcutBinding) => Promise<void>;
  alignRecordButton?: boolean;
  disabled?: boolean;
  /** When provided, renders a "Disable" knob alongside the "Record" button on the left. */
  onDisable?: () => void | Promise<void>;
  disableLabel?: string;
  /** Only allow combo keys (modifier+primary / function keys); reject single modifier keys, because global hotkeys cannot register them. */
  comboOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingModifier = useRef<ShortcutBinding | null>(null);
  const pendingTimer = useRef<number | null>(null);

  const clearPendingModifier = () => {
    if (pendingTimer.current !== null) {
      window.clearTimeout(pendingTimer.current);
      pendingTimer.current = null;
    }
    pendingModifier.current = null;
  };

  useEffect(
    () => () => {
      clearPendingModifier();
      void setShortcutRecordingActive(false);
    },
    [],
  );

  useEffect(() => {
    void setShortcutRecordingActive(recording);
    if (recording) {
      activeRecordingCount++;
    }
    return () => {
      if (recording) {
        void setShortcutRecordingActive(false);
        activeRecordingCount--;
      }
    };
  }, [recording]);

  useEffect(() => {
    if (!disabled || !recording) return;
    setRecording(false);
    clearPendingModifier();
  }, [disabled, recording]);

  const finish = async (binding: ShortcutBinding) => {
    try {
      await validateShortcutBinding(binding);
      await onSave(binding);
      clearPendingModifier();
      setRecording(false);
      setError(null);
    } catch {
      setError(t("settings.recording.comboConflict"));
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!recording || disabled) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      setRecording(false);
      setError(null);
      clearPendingModifier();
      return;
    }
    if (isModifierKey(e.key)) {
      // comboOnly: global hotkeys like Quick Agent don't support single modifier keys, prompt user to configure a real combo.
      if (comboOnly) {
        setError(t("settings.recording.comboNeedKey", "请配组合键（如 ⌘⇧J），不支持单独的修饰键"));
        return;
      }
      const primary = modifierPrimaryFromCode(e.code, e.key);
      if (!primary || pendingModifier.current?.primary === primary) return;
      clearPendingModifier();
      const binding = { primary, modifiers: [] };
      pendingModifier.current = binding;
      pendingTimer.current = window.setTimeout(() => {
        if (pendingModifier.current?.primary === primary) {
          void finish(binding);
        }
      }, 650);
      return;
    }
    clearPendingModifier();
    const primary = primaryFromKeyboardEvent(e);
    if (primary) void finish({ primary, modifiers: modifiersFromKeyboardEvent(e) });
  };

  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!recording || disabled || !isModifierKey(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const primary = modifierPrimaryFromCode(e.code, e.key);
    if (primary && pendingModifier.current?.primary === primary) {
      const binding = pendingModifier.current;
      clearPendingModifier();
      void finish(binding);
    }
  };

  const rootClasses = `flex flex-col gap-1.5 ${alignRecordButton ? "w-full" : ""}`;
  const recorderRowClasses = `flex items-center gap-2 flex-wrap ${alignRecordButton ? "w-full" : ""}`;
  const recordButtonClasses = `text-xs py-1.5 px-3.5 rounded-md font-medium font-inherit transition-colors duration-200 ${
    recording ? "bg-secondary/20 text-secondary" : "bg-secondary text-white"
  } ${disabled ? "opacity-70 cursor-default" : "cursor-pointer"}`;
  // "Disable" knob: same height as "Record Shortcut", tightly to its left, forming two side-by-side small knobs.
  const disableKnobClasses = `text-xs py-1.5 px-3 bg-transparent text-foreground-variant border border-border/40 rounded-md font-medium font-inherit ${
    recording ? "cursor-default" : "cursor-pointer"
  }`;
  // Recording button (+ optional disable knob) grouped to the right, ensuring "Disable" always stays next to "Record".
  const controlsGroupClasses = `inline-flex items-center gap-2 ${alignRecordButton ? "ml-auto" : ""}`;

  return (
    <div className={rootClasses}>
      <div className={recorderRowClasses}>
        <span className="py-1 px-2.5 rounded-md text-sm font-mono font-medium text-foreground bg-surface-variant">
          {formatComboLabel(value)}
        </span>
        <div className={controlsGroupClasses}>
          {onDisable && (
            <button
              onClick={() => {
                if (recording) return;
                void onDisable();
              }}
              disabled={recording}
              className={disableKnobClasses}
            >
              {disableLabel ?? t("settings.shortcuts.disable", "Disable")}
            </button>
          )}
          <button
            onClick={() => {
              if (disabled) return;
              setRecording(true);
              setError(null);
              clearPendingModifier();
            }}
            disabled={recording || disabled}
            className={recordButtonClasses}
          >
            {recording ? t("settings.recording.comboRecordHint") : t("settings.recording.comboRecordBtn")}
          </button>
        </div>
      </div>
      {recording && (
        <div
          tabIndex={-1}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          className="py-2 px-3 rounded-md bg-secondary/10 border border-secondary/30 text-xs text-secondary"
          ref={(el) => el?.focus()}
        >
          {t("settings.recording.comboRecordHint")}
          <div className="text-[11px] text-foreground-variant mt-1">Esc 取消</div>
        </div>
      )}
      {error && <div className="text-[11px] text-destructive">{error}</div>}
    </div>
  );
}

function modifiersFromKeyboardEvent(e: KeyboardEvent): string[] {
  const modifiers: string[] = [];
  if (e.metaKey && e.key !== "Meta") modifiers.push(currentPlatform().isMac ? "cmd" : "super");
  if (e.ctrlKey && e.key !== "Control") modifiers.push("ctrl");
  if (e.altKey && e.key !== "Alt") modifiers.push("alt");
  if (e.shiftKey && e.key !== "Shift") modifiers.push("shift");
  return modifiers;
}

function isModifierKey(key: string): boolean {
  return key === "Control" || key === "Alt" || key === "Shift" || key === "Meta";
}

function modifierPrimaryFromCode(code: string, key: string): string {
  if (key === "Shift") return "Shift";
  if (code === "ControlRight") return "RightControl";
  if (code === "ControlLeft") return "LeftControl";
  if (code === "AltRight") return "RightOption";
  if (code === "AltLeft") return "LeftOption";
  if (code === "MetaRight") return "RightCommand";
  if (code === "MetaLeft") return "LeftCommand";
  return "";
}

function primaryFromKeyboardEvent(e: KeyboardEvent): string {
  const printable = primaryFromPrintableCode(e.code);
  if (printable) return printable;
  if (e.key.length === 1) return e.key;
  const codeToName: Record<string, string> = {
    Space: "Space",
    Enter: "Enter",
    Tab: "Tab",
    Backspace: "Backspace",
    Delete: "Delete",
    ArrowUp: "ArrowUp",
    ArrowDown: "ArrowDown",
    ArrowLeft: "ArrowLeft",
    ArrowRight: "ArrowRight",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
  };
  if (/^F\d{1,2}$/.test(e.key)) return e.key;
  return codeToName[e.code] || e.key;
}

function primaryFromPrintableCode(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  const codeToPrimary: Record<string, string> = {
    Backquote: "`",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    IntlBackslash: "\\",
  };
  return codeToPrimary[code] || "";
}
