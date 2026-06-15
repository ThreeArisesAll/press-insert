// Advanced → Local Models: enable/disable and model download management for local ASR inference engines.
// Extracted from Settings.tsx AdvancedSection (streaming input moved to "Recording & Input").
// Includes Foundry Local + sherpa-onnx two local engines.

import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocalAsr } from "../../../../pages/LocalAsr";
import { detectOS } from "../../../../components/WindowChrome";
import { setActiveAsrProvider } from "../../../../lib/ipc";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../";
import { SettingRow, Toggle, type AsrPresetId } from "./shared";

export function LocalModelSection() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const os = detectOS();
  const isMac = os === "mac";
  const isWin = os === "win";
  const platformSupported = isMac || isWin;
  const switchSeqRef = useRef(0);
  const [busy, setBusy] = useState(false);
  // Pending enable target. When !== null, shows centered modal + backdrop blur; user confirms → real switch;
  // cancels → back to null. Only one modal allowed at a time.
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
      // Caller is fire-and-forget void performSwitch(...) — swallow and log here, otherwise IPC
      // failure would become an unhandled promise rejection.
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
      {/* ─── Centered confirmation modal (backdrop blur) ────────────────────────────
          Closes on backdrop click or cancel button; during switch (busy) all close paths are blocked to avoid half-switch failure. */}
      {pendingTarget && pendingNameKey && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 flex items-center justify-center p-4 z-[1000] bg-foreground/32 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPendingTarget(null);
          }}
        >
          <div className={`${STYLES.aiCard} w-full max-w-[360px] !bg-amber-400/12 !border-amber-600/55`}>
            <div className="mb-1.5 text-[13px] font-semibold text-amber-700 dark:text-amber-500">
              ⚠️ {t("settings.advanced.confirmEnableLocalTitle")}
            </div>
            <div className="mb-2.5 text-[12.5px] leading-relaxed text-foreground-variant">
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
        {/* Title + inline warning text in top-right corner. */}
        <div className="mb-3.5 flex items-start justify-between gap-3">
          <div className={`min-w-0 ${isWin ? "opacity-45" : ""}`}>
            <div className="text-sm font-semibold tracking-tight">{t("settings.advanced.localAsrTitle")}</div>
          </div>
          <div
            className={`shrink-0 max-w-[52%] pt-0.5 text-right text-[11px] font-medium leading-snug text-amber-700 dark:text-amber-500 ${isWin ? "opacity-45" : ""}`}
          >
            ⚠️ {t("settings.advanced.localAsrWarningShort")}
          </div>
        </div>

        {!platformSupported ?
          <div className="py-2 text-[12.5px] leading-relaxed text-foreground-variant">
            {t("settings.advanced.platformNotSupported")}
          </div>
        : <>
            {/* Foundry Local + sherpa-onnx rows — shown on Windows only. */}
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

        {/* "Disable local ASR" escape hatch — shown only when the inline Toggle can't be turned off
            (cross-platform abnormal profile sync). Otherwise the platform-native Toggle itself can turn it off. */}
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

        {/* Model download / loading (mirror source · model list · download · delete · set default · Foundry / sherpa)
            — consolidated into the same box with the toggle above: "Local ASR" is a single unit. */}
        {platformSupported && (
          <div className="mt-4 border-t border-border/20 pt-4">
            <LocalAsr embedded />
          </div>
        )}
      </div>
    </>
  );
}
