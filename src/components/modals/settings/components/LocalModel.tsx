import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocalAsr } from "../../../../pages/LocalAsr";
import { detectOS } from "../../../WindowChrome";
import { setActiveAsrProvider } from "../../../../lib/ipc";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES, type AsrPresetId } from "../constants";
import { SettingRow } from "./shared";
import { Toggle } from "../../../ui/Toggle";

export function LocalModel() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const os = detectOS();
  const isMac = os === "mac";
  const isWin = os === "win";
  const platformSupported = isMac || isWin;
  const switchSeqRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<AsrPresetId | null>(null);
  const activeAsrProvider = (prefs?.activeAsrProvider ?? "volcengine") as AsrPresetId;
  const isOnFoundry = activeAsrProvider === "foundry-local-whisper";
  const isOnSherpaOnnx = activeAsrProvider === "sherpa-onnx-local";
  const isOnAnyLocal = isOnFoundry || isOnSherpaOnnx;
  const requestEnable = (target: AsrPresetId) => {
    setPendingTarget(target);
  };
  const performSwitch = async (target: AsrPresetId) => {
    setBusy(true);
    const seq = ++switchSeqRef.current;
    try {
      await setActiveAsrProvider(target);
      if (seq !== switchSeqRef.current) return;
      if (prefs) {
        await updatePrefs({ ...prefs, activeAsrProvider: target });
      }
    } catch (err) {
      console.error("[settings] switch local ASR provider failed", err);
    } finally {
      if (seq === switchSeqRef.current) {
        setBusy(false);
        setPendingTarget(null);
      }
    }
  };

  const pendingNameKey =
    pendingTarget === "foundry-local-whisper" ? "asrFoundryLocalWhisper"
    : pendingTarget === "sherpa-onnx-local" ? "asrSherpaOnnxLocal"
    : null;

  return (
    <>
      {pendingTarget && pendingNameKey && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 flex items-center justify-center p-4 z-[1000] bg-foreground/32 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPendingTarget(null);
          }}
        >
          <div className={`${STYLES.aiCard} w-full max-w-[360px] !bg-amber-400/12`}>
            <div className="mb-2 text-sm font-semibold text-amber-700 dark:text-amber-500">
              ⚠️ {t("settings.advanced.confirmEnableLocalTitle")}
            </div>
            <div className="mb-2 text-xs leading-relaxed text-foreground-variant">
              {t("settings.advanced.confirmEnableLocalBody", {
                target: t(`settings.providers.presets.${pendingNameKey}`),
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button className={STYLES.aiInlineButton} disabled={busy} onClick={() => setPendingTarget(null)}>
                {t("common.cancel")}
              </button>
              <button
                className={STYLES.aiInlineButton}
                disabled={busy}
                onClick={() => void performSwitch(pendingTarget)}
              >
                {t("settings.advanced.confirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={STYLES.aiCard}>
        <div className="flex items-start justify-between gap-2">
          <div className={`min-w-0 ${isWin ? "opacity-40" : ""}`}>
            <div className="text-sm font-semibold text-foreground">{t("settings.advanced.localAsrTitle")}</div>
          </div>
          <div className={`shrink-0 max-w-[55%] text-right text-xs text-destructive ${isWin ? "opacity-40" : ""}`}>
            ⚠️ {t("settings.advanced.localAsrWarningShort")}
          </div>
        </div>

        {!platformSupported ?
          <div className="text-xs text-foreground-variant">{t("settings.advanced.platformNotSupported")}</div>
        : <>
            {isWin && (
              <>
                <SettingRow label={t("settings.providers.presets.asrFoundryLocalWhisper")}>
                  <div className="flex w-full justify-end">
                    <Toggle
                      on={isOnFoundry}
                      onToggle={
                        !busy && pendingTarget === null ?
                          (next) => {
                            if (next) requestEnable("foundry-local-whisper");
                            else void performSwitch("volcengine");
                          }
                        : undefined
                      }
                    />
                  </div>
                </SettingRow>
                <SettingRow label={t("settings.providers.presets.asrSherpaOnnxLocal")}>
                  <div className="flex w-full justify-end">
                    <Toggle
                      on={isOnSherpaOnnx}
                      onToggle={
                        !busy && pendingTarget === null ?
                          (next) => {
                            if (next) requestEnable("sherpa-onnx-local");
                            else void performSwitch("volcengine");
                          }
                        : undefined
                      }
                    />
                  </div>
                </SettingRow>
              </>
            )}
          </>
        }

        {isOnAnyLocal && !(isWin && (isOnFoundry || isOnSherpaOnnx)) && (
          <SettingRow label={t("settings.advanced.disableLocalLabel")}>
            <div className="flex w-full justify-end">
              <button
                className={STYLES.aiInlineButton}
                disabled={busy || pendingTarget !== null}
                onClick={() => void performSwitch("volcengine")}
              >
                {t("settings.advanced.disable")}
              </button>
            </div>
          </SettingRow>
        )}

        {platformSupported && (
          <div className="mt-4 [&>*:last-child]:m-0">
            <LocalAsr embedded />
          </div>
        )}
      </div>
    </>
  );
}
