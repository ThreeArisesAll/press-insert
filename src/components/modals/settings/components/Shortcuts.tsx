// Shortcut settings: translation, Q&A, switch style, and read-only shortcut hints.

import { useTranslation } from "react-i18next";
import { ShortcutRecorder } from "../../../ShortcutRecorder";
import { setQaHotkey, setSwitchStyleHotkey, setTranslationHotkey } from "../../../../lib/ipc";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../constants";
import { SectionTitle } from "./shared";

export function Shortcuts() {
  const { t } = useTranslation();
  const { prefs, hotkey, capability, updatePrefs: savePrefs } = useHotkeySettings();

  if (!prefs || !hotkey || !capability) {
    return (
      <div className={STYLES.aiCard}>
        <SectionTitle>{t("settings.shortcuts.title")}</SectionTitle>
        <p className="text-xs text-foreground-variant">{t("common.loading")}</p>
      </div>
    );
  }

  return (
    <div className={STYLES.aiCard}>
      <SectionTitle>{t("settings.shortcuts.title")}</SectionTitle>

      {/* Translation shortcut */}
      <div className={STYLES.aiCardInner}>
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
      <div className={STYLES.aiCardInner}>
        <p className="text-sm text-foreground">{t("selectionAsk.hotkey.title")}</p>
        <div className="mt-2">
          <ShortcutRecorder
            value={prefs.qaHotkey}
            alignRecordButton
            onSave={async (binding) => {
              await setQaHotkey(binding);
              await savePrefs({ ...prefs, qaHotkey: binding });
            }}
          />
        </div>
      </div>

      {/* Switch style shortcut */}
      <div className={STYLES.aiCardInner}>
        <p className="text-sm text-foreground">{t("settings.shortcuts.switchStyle")}</p>
        <div className="mt-2">
          <ShortcutRecorder
            value={prefs.switchStyleHotkey}
            alignRecordButton
            onSave={async (binding) => {
              await setSwitchStyleHotkey(binding);
              await savePrefs({ ...prefs, switchStyleHotkey: binding });
            }}
          />
        </div>
      </div>
    </div>
  );
}
