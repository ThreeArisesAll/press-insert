// 通用 → 录音与输入：录音快捷键 / 方式 / 麦克风 / 胶囊 / 静音，
// 外加「插入与剪贴板」「启动」两个折叠组。流式输入也并到这里（属于插入行为）。
// 自 Settings.tsx 的 RecordingSection 拆出，录音相关逻辑零改动。

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShortcutRecorder } from "../../../../components/ShortcutRecorder";
import { playRecordStartCue } from "../../../../lib/audioCue";
import { isHotkeyModeMigrationNoticeActive } from "../../../../lib/hotkeyMigration";
import { isTauri, listMicrophoneDevices, setDictationHotkey } from "../../../../lib/ipc";
import type { HotkeyMode, MicrophoneDevice, PasteShortcut } from "../../../../lib/types";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { MicrophoneSelect } from "./MicrophoneSelect";
import { detectOS } from "../../../../components/WindowChrome";
import { SettingsSwitchRow, SegmentedControl, SettingsCollapsible, STYLES } from "../";

async function autostartIsEnabled(): Promise<boolean> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("plugin:autostart|is_enabled");
}

async function autostartEnable(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("plugin:autostart|enable");
}

async function autostartDisable(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("plugin:autostart|disable");
}

export function RecordingInputSection() {
  const { t } = useTranslation();
  const os = detectOS();
  const { prefs, capability, hotkey, updatePrefs: savePrefs } = useHotkeySettings();
  const [microphoneDevices, setMicrophoneDevices] = useState<MicrophoneDevice[]>([]);
  const [microphoneDevicesLoaded, setMicrophoneDevicesLoaded] = useState(false);
  const [microphoneDevicesError, setMicrophoneDevicesError] = useState<string | null>(null);

  const loadMicrophoneDevices = useCallback(
    async (signal?: { cancelled: boolean }, options: { showLoading?: boolean } = {}) => {
      if (options.showLoading ?? true) {
        setMicrophoneDevicesLoaded(false);
      }
      setMicrophoneDevicesError(null);
      try {
        const devices = await listMicrophoneDevices();
        if (signal?.cancelled) return;
        setMicrophoneDevices(devices);
        setMicrophoneDevicesLoaded(true);
      } catch (err) {
        console.error("[settings] list microphone devices failed", err);
        if (signal?.cancelled) return;
        setMicrophoneDevices([]);
        setMicrophoneDevicesError(err instanceof Error ? err.message : String(err));
        setMicrophoneDevicesLoaded(true);
      }
    },
    [],
  );

  useEffect(() => {
    const signal = { cancelled: false };
    void loadMicrophoneDevices(signal);
    return () => {
      signal.cancelled = true;
    };
  }, [loadMicrophoneDevices]);

  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    async function listenForDeviceChanges() {
      const { listen } = await import("@tauri-apps/api/event");
      if (cancelled) return;
      const stopListening = await listen("microphone:devices-changed", () => {
        void loadMicrophoneDevices(undefined, { showLoading: false });
      });
      if (cancelled) {
        stopListening();
        return;
      }
      unlisten = stopListening;
    }
    void listenForDeviceChanges();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [loadMicrophoneDevices]);

  if (!prefs || !capability || !hotkey) {
    return (
      <div className={STYLES.panel}>
        <p className="text-xs text-foreground-variant">{t("common.loading")}</p>
      </div>
    );
  }

  const onModeChange = (mode: HotkeyMode) => savePrefs({ ...prefs, hotkey: { ...prefs.hotkey, mode } });
  const onShowCapsuleChange = (showCapsule: boolean) => savePrefs({ ...prefs, showCapsule });
  const onMuteDuringRecordingChange = (muteDuringRecording: boolean) => savePrefs({ ...prefs, muteDuringRecording });
  const onAudioCueChange = (audioCueOnRecord: boolean) => savePrefs({ ...prefs, audioCueOnRecord });
  const onMicrophoneDeviceChange = (microphoneDeviceName: string) => savePrefs({ ...prefs, microphoneDeviceName });
  const onRestoreClipboardChange = (restoreClipboardAfterPaste: boolean) =>
    savePrefs({ ...prefs, restoreClipboardAfterPaste });
  const onPasteShortcutChange = (pasteShortcut: PasteShortcut) => savePrefs({ ...prefs, pasteShortcut });
  const onAllowNonTsfFallbackChange = (allowNonTsfInsertionFallback: boolean) =>
    savePrefs({ ...prefs, allowNonTsfInsertionFallback });
  const onStartMinimizedChange = (startMinimized: boolean) => savePrefs({ ...prefs, startMinimized });
  const onAutoUpdateCheckChange = (autoUpdateCheck: boolean) => savePrefs({ ...prefs, autoUpdateCheck });

  const modeOptions: Array<{ value: HotkeyMode; label: string }> = [
    { value: "toggle", label: t("settings.recording.modeToggle") },
    { value: "hold", label: t("settings.recording.modeHold") },
  ];

  const preferredMicrophoneAvailable = Boolean(
    prefs.microphoneDeviceName && microphoneDevices.some((device) => device.name === prefs.microphoneDeviceName),
  );
  const effectiveMicrophoneDeviceName =
    prefs.microphoneDeviceName && (!microphoneDevicesLoaded || preferredMicrophoneAvailable) ?
      prefs.microphoneDeviceName
    : "";

  return (
    <>
      {/* Migration notice */}
      {isHotkeyModeMigrationNoticeActive() && (
        <div className="py-3 px-3.5 rounded-lg bg-secondary/10 border border-secondary/20">
          <p className="text-xs font-semibold text-secondary mb-1">{t("settings.recording.migrationNoticeTitle")}</p>
          <p className="text-[11px] text-foreground-variant leading-relaxed">
            {t("settings.recording.migrationNoticeDesc")}
          </p>
        </div>
      )}

      {/* Recording hotkey */}
      <div className={STYLES.panel}>
        <p className="text-sm text-foreground">{t("settings.recording.hotkeyLabel")}</p>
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

      {/* Trigger mode */}
      <SegmentedControl
        label={t("settings.recording.modeLabel")}
        description={t("settings.recording.modeDesc")}
        options={modeOptions}
        value={prefs.hotkey.mode}
        onChange={onModeChange}
      />

      {/* Microphone */}
      <div className={STYLES.panel}>
        <p className="text-sm text-foreground">{t("settings.recording.microphoneLabel")}</p>
        <p className="mt-1 text-xs text-foreground-variant">{t("settings.recording.microphoneDesc")}</p>
        <div className="mt-2">
          <MicrophoneSelect
            devices={microphoneDevices}
            selectedName={effectiveMicrophoneDeviceName}
            onSelect={onMicrophoneDeviceChange}
            onOpen={() => {
              void loadMicrophoneDevices(undefined, { showLoading: false });
            }}
          />
        </div>
        {microphoneDevicesError && (
          <p className="mt-1.5 text-[11px] text-destructive leading-normal">
            {t("settings.recording.microphoneLoadError", { message: microphoneDevicesError })}
          </p>
        )}
      </div>

      {/* Capsule */}
      {os !== "linux" && (
        <SettingsSwitchRow
          title={t("settings.recording.capsuleLabel")}
          description={t("settings.recording.capsuleDesc")}
          checked={prefs.showCapsule}
          onToggle={() => onShowCapsuleChange(!prefs.showCapsule)}
        />
      )}

      {/* Mute while recording */}
      <SettingsSwitchRow
        title={t("settings.recording.muteDuringRecordingLabel")}
        description={t("settings.recording.muteDuringRecordingDesc")}
        checked={prefs.muteDuringRecording}
        onToggle={() => onMuteDuringRecordingChange(!prefs.muteDuringRecording)}
      />

      {/* Audio cue */}
      <div className="flex items-center justify-between gap-2 rounded-lg bg-surface p-4">
        <div className="min-w-0 space-y-1">
          <p className="text-sm text-foreground">{t("settings.recording.audioCueLabel")}</p>
          <p className="text-xs text-foreground-variant">{t("settings.recording.audioCueDesc")}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => playRecordStartCue()}
            className="inline-flex items-center justify-center rounded-sm bg-surface-variant px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-primary perfect-flat"
          >
            {t("settings.recording.audioCuePreview")}
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.audioCueOnRecord}
            aria-label={t("settings.recording.audioCueLabel")}
            onClick={() => onAudioCueChange(!prefs.audioCueOnRecord)}
            className={`relative h-6 w-11 rounded-full transition-colors duration-200 perfect-flat cursor-pointer ${
              prefs.audioCueOnRecord ? "bg-secondary" : "bg-surface-variant"
            }`}
          >
            <span
              className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background transition-transform duration-200 ${
                prefs.audioCueOnRecord ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Streaming insert (linux only) */}
      {os === "linux" && (
        <SettingsSwitchRow
          title={t("settings.advanced.streamingInsertLabel")}
          description=""
          checked={!!prefs.streamingInsert}
          onToggle={() => void savePrefs({ ...prefs, streamingInsert: !prefs.streamingInsert })}
        />
      )}

      {/* ─── 插入与剪贴板（折叠，仅 macOS / Windows） ──────────────── */}
      {os !== "linux" && (
        <SettingsCollapsible title={t("settings.recording.insertGroupTitle")}>
          <SettingsSwitchRow
            title={t("settings.recording.restoreClipboardLabel")}
            description={t("settings.recording.restoreClipboardDesc")}
            checked={prefs.restoreClipboardAfterPaste}
            onToggle={() => onRestoreClipboardChange(!prefs.restoreClipboardAfterPaste)}
          />
          {capability.adapter !== "macEventTap" && (
            <div className={STYLES.panel}>
              <p className="text-sm text-foreground">{t("settings.recording.pasteShortcutLabel")}</p>
              <p className="mt-1 text-xs text-foreground-variant">{t("settings.recording.pasteShortcutDesc")}</p>
              <div className="mt-2 grid grid-cols-1 gap-2">
                {(
                  [
                    { value: "ctrlV", label: t("settings.recording.pasteShortcutCtrlV") },
                    { value: "ctrlShiftV", label: t("settings.recording.pasteShortcutCtrlShiftV") },
                    { value: "shiftInsert", label: t("settings.recording.pasteShortcutShiftInsert") },
                  ] as Array<{ value: PasteShortcut; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`rounded-sm p-2 text-xs uppercase transition-colors duration-200 ${
                      prefs.pasteShortcut === opt.value ?
                        "bg-secondary text-foreground"
                      : "bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground"
                    }`}
                    onClick={() => onPasteShortcutChange(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {capability.adapter === "windowsLowLevel" && (
            <SettingsSwitchRow
              title={t("settings.recording.allowNonTsfFallbackLabel")}
              description={t("settings.recording.allowNonTsfFallbackDesc")}
              checked={prefs.allowNonTsfInsertionFallback}
              onToggle={() => onAllowNonTsfFallbackChange(!prefs.allowNonTsfInsertionFallback)}
            />
          )}
          <SettingsSwitchRow
            title={t("settings.advanced.streamingInsertLabel")}
            description=""
            checked={!!prefs.streamingInsert}
            onToggle={() => void savePrefs({ ...prefs, streamingInsert: !prefs.streamingInsert })}
          />
          <SettingsSwitchRow
            title={t("settings.advanced.streamingInsertSaveClipboardLabel")}
            description=""
            checked={!!prefs.streamingInsertSaveClipboard}
            onToggle={() =>
              void savePrefs({ ...prefs, streamingInsertSaveClipboard: !prefs.streamingInsertSaveClipboard })
            }
          />
        </SettingsCollapsible>
      )}

      {/* ─── 启动（折叠） ──────────────────────────────────────────── */}
      <SettingsCollapsible title={t("settings.recording.startupGroupTitle")}>
        <AutostartRow />
        <SettingsSwitchRow
          title={t("settings.recording.startMinimizedLabel")}
          description={t("settings.recording.startMinimizedDesc")}
          checked={prefs.startMinimized}
          onToggle={() => onStartMinimizedChange(!prefs.startMinimized)}
        />
        <SettingsSwitchRow
          title={t("settings.recording.autoUpdateCheckLabel")}
          description={t("settings.recording.autoUpdateCheckDesc")}
          checked={prefs.autoUpdateCheck}
          onToggle={() => onAutoUpdateCheckChange(!prefs.autoUpdateCheck)}
        />
        {capability.statusHint && (
          <p className="text-[11px] text-foreground-variant leading-normal">{capability.statusHint}</p>
        )}
      </SettingsCollapsible>
    </>
  );
}

// 不存进 prefs：autostart 状态由 OS 持有（mac LaunchAgent plist / linux .desktop /
// windows HKCU\Run），prefs 缓存反而会与 OS 真相不一致。issue #194。
function AutostartRow() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // 切 plist / 注册表失败时给用户看的错误。null = 没有失败/上次操作已成功。
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri) {
      setLoaded(true);
      return;
    }
    let cancelled = false;
    autostartIsEnabled()
      .then((v: boolean) => {
        if (!cancelled) {
          setEnabled(v);
          setLoaded(true);
        }
      })
      .catch((err: unknown) => {
        console.error("[autostart] isEnabled failed", err);
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onToggle = async (next: boolean) => {
    setEnabled(next);
    setError(null);
    try {
      if (!isTauri) return;
      if (next) await autostartEnable();
      else await autostartDisable();
    } catch (err) {
      console.error("[autostart] toggle failed", err);
      setEnabled(!next);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-surface p-4">
      <div className="min-w-0 space-y-1">
        <p className="text-sm text-foreground">{t("settings.recording.startupAtBoot")}</p>
        <p className="text-xs text-foreground-variant">{t("settings.recording.startupAtBootDesc")}</p>
        {error && (
          <p className="text-[11px] text-destructive leading-normal">
            {t("settings.recording.startupAtBootError", { message: error })}
          </p>
        )}
      </div>
      {loaded && (
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t("settings.recording.startupAtBoot")}
          onClick={() => void onToggle(!enabled)}
          className={`relative h-6 w-11 rounded-full transition-colors duration-200 perfect-flat cursor-pointer ${
            enabled ? "bg-secondary" : "bg-surface-variant"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background transition-transform duration-200 ${
              enabled ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </button>
      )}
    </div>
  );
}
