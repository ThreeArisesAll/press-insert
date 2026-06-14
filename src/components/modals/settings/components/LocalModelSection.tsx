// 高级 → 本地模型：本地 ASR 推理引擎的启用 / 禁用 + 模型下载管理。
// 自 Settings.tsx 的 AdvancedSection 拆出（流式输入已挪到「录音与输入」）。
// 含 Foundry Local + sherpa-onnx 两条本地引擎。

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
  // 待确认的启用目标。!== null 时中央 modal 弹出 + 背景模糊；用户点确认 → 真切；
  // 点取消 → 回到 null。一次只允许一个 modal。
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
      // 调用方是 void performSwitch(...) 即发即忘 —— 这里吞掉并记日志，否则 IPC
      // 失败会冒成未处理的 promise rejection。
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
      {/* ─── 屏幕中央确认 modal（背景模糊） ─────────────────────────────
          点击遮罩或取消按钮关闭；切换中（busy）禁止任何关闭路径以免半切失败。 */}
      {pendingTarget && pendingNameKey && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 flex items-center justify-center p-4"
          style={{
            zIndex: 1000,
            background: "rgba(0, 0, 0, 0.32)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPendingTarget(null);
          }}
        >
          <div
            className={`${STYLES.aiCard} w-full max-w-[360px]`}
            style={{ background: "rgba(255, 188, 60, 0.12)", border: "1px solid rgba(220, 110, 0, 0.55)" }}
          >
            <div className="mb-1.5 text-[13px] font-semibold text-[#A04500]">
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
        {/* 标题 + 右上角 inline 警告小字。 */}
        <div className="mb-3.5 flex items-start justify-between gap-3">
          <div className={`min-w-0 ${isWin ? "opacity-45" : ""}`}>
            <div className="text-sm font-semibold tracking-tight">{t("settings.advanced.localAsrTitle")}</div>
          </div>
          <div
            className={`shrink-0 max-w-[52%] pt-0.5 text-right text-[11px] font-medium leading-snug text-[#A04500] ${isWin ? "opacity-45" : ""}`}
          >
            ⚠️ {t("settings.advanced.localAsrWarningShort")}
          </div>
        </div>

        {!platformSupported ?
          <div className="py-2 text-[12.5px] leading-relaxed text-foreground-variant">
            {t("settings.advanced.platformNotSupported")}
          </div>
        : <>
            {/* Foundry Local + sherpa-onnx 行 —— 仅 Windows 露出。 */}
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

        {/* 「禁用本地 ASR」逃生入口——只在行内 Toggle 关不掉的场景露出（跨平台
            异常 profile 同步）。否则平台本机 Toggle 自身就能 off。 */}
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

        {/* 模型下载 / 加载（镜像源 · 模型列表 · 下载 · 删除 · 设为默认 · Foundry / sherpa）
            —— 跟上面的启动开关收进同一个框：「本地 ASR」是一个整体。 */}
        {platformSupported && (
          <div className="mt-4 border-t border-border/20 pt-4">
            <LocalAsr embedded />
          </div>
        )}
      </div>
    </>
  );
}
