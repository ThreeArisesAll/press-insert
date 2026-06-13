// 快捷键设置：开始/停止、翻译、问答、切风格、唤起 App、以及只读取消/确认提示。

import { useTranslation } from "react-i18next";
import { ShortcutRecorder } from "../../../../components/ShortcutRecorder";
import {
  defaultLessComputerShortcut,
  defaultOpenAppShortcut,
  defaultQaShortcut,
  defaultSwitchStyleShortcut,
} from "../../../../lib/hotkey";
import {
  setDictationHotkey,
  setOpenAppHotkey,
  setQaHotkey,
  setSwitchStyleHotkey,
  setTranslationHotkey,
} from "../../../../lib/ipc";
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

  const readonlyRows: Array<[string, string]> = [
    [t("settings.shortcuts.cancel"), "Esc"],
    ...(os !== "linux" ?
      ([[t("settings.shortcuts.confirm"), t("settings.shortcuts.confirmHint")]] as Array<[string, string]>)
    : []),
  ];

  return (
    <>
      {/* Start/Stop recording */}
      <div className={STYLES.panel}>
        <p className="text-sm text-foreground">{t("settings.shortcuts.startStop")}</p>
        <div className="mt-2">
          <ShortcutRecorder
            value={prefs.dictationHotkey}
            alignRecordButton
            onSave={async (binding) => {
              await setDictationHotkey(binding);
              await savePrefs({ ...prefs, dictationHotkey: binding });
            }}
          />
        </div>
        <p className="mt-1.5 text-[11px] text-foreground-variant">
          {hotkey.mode === "hold" ? t("hotkey.modeHoldSuffix") : t("hotkey.modeToggleSuffix")}
        </p>
      </div>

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

      {/* Open app shortcut */}
      <div className={STYLES.panel}>
        <p className="text-sm text-foreground">{t("settings.shortcuts.openApp")}</p>
        <div className="mt-2">
          {prefs.openAppHotkey ?
            <ShortcutRecorder
              value={prefs.openAppHotkey}
              alignRecordButton
              onSave={async (binding) => {
                await setOpenAppHotkey(binding);
                await savePrefs({ ...prefs, openAppHotkey: binding });
              }}
              onDisable={async () => {
                await setOpenAppHotkey(null);
                await savePrefs({ ...prefs, openAppHotkey: null });
              }}
            />
          : <button
              onClick={async () => {
                const binding = defaultOpenAppShortcut();
                await setOpenAppHotkey(binding);
                await savePrefs({ ...prefs, openAppHotkey: binding });
              }}
              className={enableBtnClass}
            >
              {t("settings.shortcuts.enable", "Enable")}
            </button>
          }
        </div>
      </div>

      {/* Coding Agent voice hotkey (macOS only) */}
      {os === "mac" && (
        <div className={STYLES.panel}>
          <div className="min-w-0">
            <p className="text-sm text-foreground">{t("settings.codingAgent.title")}</p>
            <p className="mt-1 text-xs text-foreground-variant">{t("settings.codingAgent.voiceHotkeyDesc")}</p>
          </div>
          <div className="mt-2">
            {prefs.codingAgentEnabled && prefs.codingAgentVoiceHotkey ?
              <ShortcutRecorder
                value={prefs.codingAgentVoiceHotkey}
                alignRecordButton
                onSave={async (binding) => {
                  await savePrefs({ ...prefs, codingAgentVoiceHotkey: binding });
                }}
                onDisable={async () => {
                  await savePrefs({ ...prefs, codingAgentVoiceHotkey: null });
                }}
              />
            : <button
                onClick={() =>
                  void savePrefs({
                    ...prefs,
                    codingAgentEnabled: true,
                    codingAgentVoiceHotkey: prefs.codingAgentVoiceHotkey ?? defaultLessComputerShortcut(),
                  })
                }
                className={enableBtnClass}
              >
                {t("settings.shortcuts.enable", "Enable")}
              </button>
            }
          </div>
        </div>
      )}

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
