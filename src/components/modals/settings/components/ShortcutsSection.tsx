// Shortcut settings: translation, Q&A, switch style, and read-only shortcut hints.

import { useTranslation } from "react-i18next";
import { ShortcutRecorder } from "../../../../components/ShortcutRecorder";
import { defaultQaShortcut, defaultSwitchStyleShortcut } from "../../../../lib/hotkey";
import { setQaHotkey, setSwitchStyleHotkey, setTranslationHotkey } from "../../../../lib/ipc";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { detectOS } from "../../../../components/WindowChrome";
import { STYLES } from "../";

const enableBtnClass =
  "self-start text-xs py-1.5 px-3.5 bg-secondary text-white rounded-sm font-medium font-inherit cursor-pointer transition-colors duration-200";

export function ShortcutsSection() {
  const { t } = useTranslation();
  const os = detectOS();
  const { prefs, hotkey, capability, updatePrefs: savePrefs } = useHotkeySettings();

  if (!prefs || !hotkey || !capability) {
    return (
      <div className={STYLES.panel}>
        <p className="text-xs text-foreground-variant">{t("common.loading")}</p>
      </div>
    );
  }

  const insertShortcutHint = os === "mac" ? "Insert / ⌥⌘I" : "Insert / Ctrl+Alt+I";

  const readonlyRows: Array<[string, string]> = [
    [t("settings.shortcuts.quickInsert"), insertShortcutHint],
    [t("settings.shortcuts.cancel"), "Esc"],
    [t("settings.shortcuts.confirm"), t("settings.shortcuts.confirmHint")] as [string, string],
  ];

  return (
    <>
      {/* Translation shortcut */}
      <div className={STYLES.panel}>
        <p className="text-sm text-foreground">{t("translation.hotkey.title", "Translation shortcut")}</p>
        <div className="mt-2">
          <ShortcutRecorder
            value={prefs.translationHotkey}
            alignRecordButton
            onSave={async (binding) => {
              await setTranslationHotkey(binding);
              await savePrefs({ ...prefs, translationHotkey: binding });
            }}
          />
        </div>
      </div>

      {/* QA shortcut */}
      <div className={STYLES.panel}>
        <p className="text-sm text-foreground">{t("selectionAsk.hotkey.title")}</p>
        <div className="mt-2">
          {prefs.qaHotkey ?
            <ShortcutRecorder
              value={prefs.qaHotkey}
              alignRecordButton
              onSave={async (binding) => {
                await setQaHotkey(binding);
                await savePrefs({ ...prefs, qaHotkey: binding });
              }}
              onDisable={async () => {
                await setQaHotkey(null);
                await savePrefs({ ...prefs, qaHotkey: null });
              }}
            />
          : <button
              onClick={async () => {
                const binding = defaultQaShortcut();
                await setQaHotkey(binding);
                await savePrefs({ ...prefs, qaHotkey: binding });
              }}
              className={enableBtnClass}
            >
              {t("selectionAsk.hotkey.enable", "Enable")}
            </button>
          }
        </div>
      </div>

      {/* Switch style shortcut */}
      <div className={STYLES.panel}>
        <p className="text-sm text-foreground">{t("settings.shortcuts.switchStyle")}</p>
        <div className="mt-2">
          {prefs.switchStyleHotkey ?
            <ShortcutRecorder
              value={prefs.switchStyleHotkey}
              alignRecordButton
              onSave={async (binding) => {
                await setSwitchStyleHotkey(binding);
                await savePrefs({ ...prefs, switchStyleHotkey: binding });
              }}
              onDisable={async () => {
                await setSwitchStyleHotkey(null);
                await savePrefs({ ...prefs, switchStyleHotkey: null });
              }}
            />
          : <button
              onClick={async () => {
                const binding = defaultSwitchStyleShortcut();
                await setSwitchStyleHotkey(binding);
                await savePrefs({ ...prefs, switchStyleHotkey: binding });
              }}
              className={enableBtnClass}
            >
              {t("settings.shortcuts.enable", "Enable")}
            </button>
          }
        </div>
      </div>

      {/* Read-only shortcut hints */}
      {readonlyRows.map(([k, v]) => (
        <div key={k} className={STYLES.panel}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-foreground">{k}</p>
            <kbd className="inline-flex items-center gap-1 py-1 px-2.5 text-xs font-mono rounded-sm bg-surface-variant border border-border/40 shadow-[0_1px_0_rgba(0,0,0,0.04)] text-foreground-variant">
              {v}
            </kbd>
          </div>
        </div>
      ))}
    </>
  );
}
