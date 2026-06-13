// 快捷键设置：开始/停止、翻译、问答、切风格、唤起 App、以及只读取消/确认提示。

import { useTranslation } from "react-i18next";
import { ShortcutRecorder } from "../../components/ShortcutRecorder";
import {
  defaultLessComputerShortcut,
  defaultOpenAppShortcut,
  defaultQaShortcut,
  defaultSwitchStyleShortcut,
} from "../../lib/hotkey";
import {
  setDictationHotkey,
  setOpenAppHotkey,
  setQaHotkey,
  setSwitchStyleHotkey,
  setTranslationHotkey,
} from "../../lib/ipc";
import { useHotkeySettings } from "../../state/HotkeySettingsContext";
import { Card } from "../_atoms";
import { SettingRow } from "./shared";
import { detectOS } from "../../components/WindowChrome";

const enableBtnClass =
  "self-start text-xs py-1.5 px-3.5 bg-secondary text-white rounded-md font-medium font-inherit cursor-pointer transition-colors duration-200";

export function ShortcutsSection() {
  const { t } = useTranslation();
  const os = detectOS();
  const { prefs, hotkey, capability, updatePrefs: savePrefs } = useHotkeySettings();

  if (!prefs || !hotkey || !capability) {
    return (
      <Card>
        <div className="text-xs text-foreground-variant">{t("common.loading")}</div>
      </Card>
    );
  }

  const readonlyRows: Array<[string, string]> = [
    [t("settings.shortcuts.cancel"), "Esc"],
    ...(os !== "linux" ?
      ([[t("settings.shortcuts.confirm"), t("settings.shortcuts.confirmHint")]] as Array<[string, string]>)
    : []),
  ];
  return (
    <Card>
      <div className="text-sm font-semibold mb-1.5">{t("settings.shortcuts.title")}</div>
      <SettingRow label={t("settings.shortcuts.startStop")}>
        <div className="flex flex-col gap-1.5 w-full">
          <ShortcutRecorder
            value={prefs.dictationHotkey}
            alignRecordButton
            onSave={async (binding) => {
              await setDictationHotkey(binding);
              await savePrefs({ ...prefs, dictationHotkey: binding });
            }}
          />
          <div className="text-[11px] text-foreground-variant">
            {hotkey.mode === "hold" ? t("hotkey.modeHoldSuffix") : t("hotkey.modeToggleSuffix")}
          </div>
        </div>
      </SettingRow>
      <SettingRow label={t("translation.hotkey.title", "Translation shortcut")}>
        <ShortcutRecorder
          value={prefs.translationHotkey}
          alignRecordButton
          onSave={async (binding) => {
            await setTranslationHotkey(binding);
            await savePrefs({ ...prefs, translationHotkey: binding });
          }}
        />
      </SettingRow>
      <SettingRow label={t("selectionAsk.hotkey.title")}>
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
      </SettingRow>
      <SettingRow label={t("settings.shortcuts.switchStyle")}>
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
      </SettingRow>
      <SettingRow label={t("settings.shortcuts.openApp")}>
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
      </SettingRow>
      {os === "mac" && (
        <SettingRow label={t("settings.codingAgent.title")} desc={t("settings.codingAgent.voiceHotkeyDesc")}>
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
        </SettingRow>
      )}
      {readonlyRows.map(([k, v]) => (
        <SettingRow key={k} label={k}>
          <kbd className="inline-flex items-center gap-1 py-1 px-2.5 text-xs font-mono rounded-md bg-surface-variant border border-border/40 shadow-[0_1px_0_rgba(0,0,0,0.04)] text-foreground-variant">
            {v}
          </kbd>
        </SettingRow>
      ))}
    </Card>
  );
}
