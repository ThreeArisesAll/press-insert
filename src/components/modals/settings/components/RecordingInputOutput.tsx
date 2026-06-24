import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShortcutRecorder } from "../../../ShortcutRecorder";
import { playRecordStartCue } from "../../../../lib/audioCue";
import { isHotkeyModeMigrationNoticeActive } from "../../../../lib/hotkeyMigration";
import {
  isTauri,
  listMicrophoneDevices,
  setDictationHotkey,
  setQaHotkey,
  setTranslationHotkey,
} from "../../../../lib/ipc";
import { SUPPORTED_LANGUAGES, type HotkeyMode, type MicrophoneDevice, type PasteShortcut } from "../../../../lib/types";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { usePersistPrefs } from "../../../../hooks/usePersistPrefs";
import { Microphone } from "./Microphone";
import { LanguageVariants } from "./LanguageVariants";
import { SettingsSwitch } from "../../../ui/SettingsSwitch";
import { SegmentedControl } from "../../../ui/SegmentedControl";
import { Toggle } from "../../../ui/Toggle";
import { STYLES } from "../constants";
import { clamp } from "../utils";
import { SectionTitle } from "./shared";

export function RecordingInputOutput() {
  const { t } = useTranslation();
  const { prefs, capability, hotkey, updatePrefs: savePrefs } = useHotkeySettings();
  const persistPrefs = usePersistPrefs("translation");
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
      <div className={STYLES.aiCard}>
        <SectionTitle>{t("settings.recording.title")}</SectionTitle>
        <p className="text-xs text-foreground-variant">{t("common.loading")}</p>
      </div>
    );
  }

  const onModeChange = (mode: HotkeyMode) => savePrefs({ ...prefs, hotkey: { ...prefs.hotkey, mode } });
  const onShowCapsuleChange = (showCapsule: boolean) => savePrefs({ ...prefs, showCapsule });
  const onMuteDuringRecordingChange = (muteDuringRecording: boolean) => savePrefs({ ...prefs, muteDuringRecording });
  const onAudioCueChange = (audioCueOnRecord: boolean) => savePrefs({ ...prefs, audioCueOnRecord });
  const onMicrophoneDeviceChange = (microphoneDeviceName: string) => savePrefs({ ...prefs, microphoneDeviceName });
  const onPasteShortcutChange = (pasteShortcut: PasteShortcut) => savePrefs({ ...prefs, pasteShortcut });
  const onAllowNonTsfFallbackChange = (allowNonTsfInsertionFallback: boolean) =>
    savePrefs({ ...prefs, allowNonTsfInsertionFallback });
  const onPolishContextWindowChange = (raw: string) => {
    const parsed = raw === "" ? 0 : Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) return;
    void savePrefs({ ...prefs, polishContextWindowMinutes: clamp(parsed, 0, 45) });
  };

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

  useEffect(() => {
    if (microphoneDevicesLoaded && prefs.microphoneDeviceName && !preferredMicrophoneAvailable) {
      savePrefs({ ...prefs, microphoneDeviceName: "" });
    }
  }, [microphoneDevicesLoaded, preferredMicrophoneAvailable, prefs, savePrefs]);

  return (
    <div className={`${STYLES.aiCard} gap-4 space-y-4`}>
      <SectionTitle>{t("settings.recording.title")}</SectionTitle>

      {isHotkeyModeMigrationNoticeActive() && (
        <div className="bg-secondary p-3 rounded-sm">
          <p className="text-sm text-secondary mb-1">{t("settings.recording.migrationNoticeTitle")}</p>
          <p className="text-xs text-foreground-variant">{t("settings.recording.migrationNoticeDesc")}</p>
        </div>
      )}

      <div className={`${STYLES.aiCardInner} grid grid-cols-2 gap-2 items-center`}>
        <div>
          <p className="text-sm text-foreground mb-1">{t("settings.recording.microphoneLabel")}</p>
          <p className="text-xs text-foreground-variant">{t("settings.recording.microphoneDesc")}</p>
        </div>
        <div className="flex flex-col justify-center items-end">
          <Microphone
            devices={microphoneDevices}
            selectedName={effectiveMicrophoneDeviceName}
            onSelect={onMicrophoneDeviceChange}
            onOpen={() => {
              void loadMicrophoneDevices(undefined, { showLoading: false });
            }}
          />
          {microphoneDevicesError && (
            <p className="mt-2 text-xs text-destructive">
              {t("settings.recording.microphoneLoadError", { message: microphoneDevicesError })}
            </p>
          )}
        </div>
      </div>

      {/* Trigger mode */}
      <SegmentedControl
        className="!bg-background"
        label={t("settings.recording.modeLabel")}
        description={t("settings.recording.modeDesc")}
        options={modeOptions}
        value={prefs.hotkey.mode}
        onChange={onModeChange}
      />

      {/* Shortcuts group */}
      <div className={`${STYLES.aiCardInner} space-y-4`}>
        <div>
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
        </div>

        <div>
          <p className="text-sm text-foreground">{t("translation.hotkey.title")}</p>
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

        <div>
          <p className="text-sm text-foreground">{t("SelectionQa.hotkey.title")}</p>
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
      </div>

      {/* Capsule */}
      <SettingsSwitch
        className="!bg-background"
        title={t("settings.recording.capsuleLabel")}
        description={t("settings.recording.capsuleDesc")}
        checked={prefs.showCapsule}
        onToggle={() => onShowCapsuleChange(!prefs.showCapsule)}
      />

      {/* Mute while recording */}
      <SettingsSwitch
        className="!bg-background"
        title={t("settings.recording.muteDuringRecordingLabel")}
        description={t("settings.recording.muteDuringRecordingDesc")}
        checked={prefs.muteDuringRecording}
        onToggle={() => onMuteDuringRecordingChange(!prefs.muteDuringRecording)}
      />

      {/* Audio cue */}
      <div className={`${STYLES.aiCardInner} flex items-center justify-between gap-2`}>
        <div className="min-w-0 space-y-1">
          <p className="text-sm text-foreground">{t("settings.recording.audioCueLabel")}</p>
          <p className="text-xs text-foreground-variant">{t("settings.recording.audioCueDesc")}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button type="button" onClick={() => playRecordStartCue()} className={STYLES.aiInlineButton}>
            {t("settings.recording.audioCuePreview")}
          </button>
          <Toggle on={prefs.audioCueOnRecord} onToggle={() => onAudioCueChange(!prefs.audioCueOnRecord)} />
        </div>
      </div>

      {/* Preferred languages */}
      <div className={`${STYLES.aiCardInner}`}>
        <p className="text-sm text-foreground mb-1">{t("translation.working.title")}</p>
        <p className="text-xs text-foreground-variant mb-2">{t("translation.working.desc")}</p>
        <div className="flex flex-wrap gap-2">
          {SUPPORTED_LANGUAGES.map((lang) => {
            const checked = prefs.workingLanguages.includes(lang);
            return (
              <button
                key={lang}
                onClick={() => {
                  const next =
                    checked ? prefs.workingLanguages.filter((l) => l !== lang) : [...prefs.workingLanguages, lang];
                  void persistPrefs(
                    (current) => ({ ...current, workingLanguages: next }),
                    t("translation.save.workingFailed"),
                  );
                }}
                className={`rounded-sm px-3 py-2 text-xs transition-colors duration-200 ${checked ? "bg-secondary text-foreground" : "bg-surface-variant hover:bg-primary text-foreground-variant hover:text-foreground"}`}
              >
                {lang}
              </button>
            );
          })}
        </div>
      </div>

      <LanguageVariants />

      <div className={`${STYLES.aiCardInner} grid grid-cols-2 gap-2 items-center`}>
        <div>
          <p className="text-sm text-foreground">{t("settings.recording.polishContextWindowLabel")}</p>
          <p className="mt-1 text-xs text-foreground-variant">{t("settings.recording.polishContextWindowDesc")}</p>
        </div>
        <div className="flex justify-end">
          <input
            type="number"
            min={0}
            max={45}
            value={prefs.polishContextWindowMinutes}
            onChange={(e) => onPolishContextWindowChange(e.target.value)}
            className={`${STYLES.aiInput} w-160`}
          />
        </div>
      </div>

      {capability.adapter !== "macEventTap" && (
        <div className={STYLES.aiCardInner}>
          <p className="text-sm text-foreground">{t("settings.recording.pasteShortcutLabel")}</p>
          <p className="mt-1 text-xs text-foreground-variant">{t("settings.recording.pasteShortcutDesc")}</p>
          <div className="mt-2 grid grid-cols-1 gap-2">
            {(
              [
                { value: "ctrlV", label: t("settings.recording.pasteShortcutCtrlV") },
                { value: "ctrlShiftV", label: t("settings.recording.pasteShortcutCtrlShiftV") },
              ] as Array<{ value: PasteShortcut; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`${
                  prefs.pasteShortcut === opt.value ?
                    `${STYLES.segmentButton} bg-secondary text-foreground`
                  : `${STYLES.segmentButton} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`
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
        <SettingsSwitch
          title={t("settings.recording.allowNonTsfFallbackLabel")}
          description={t("settings.recording.allowNonTsfFallbackDesc")}
          checked={prefs.allowNonTsfInsertionFallback}
          onToggle={() => onAllowNonTsfFallbackChange(!prefs.allowNonTsfInsertionFallback)}
        />
      )}

      <SettingsSwitch
        className="!bg-background"
        title={t("settings.advanced.streamingInsertLabel")}
        description={t("settings.advanced.streamingInsertDesc")}
        checked={!!prefs.streamingInsert}
        onToggle={() => void savePrefs({ ...prefs, streamingInsert: !prefs.streamingInsert })}
      />

      <SettingsSwitch
        className="!bg-background"
        title={t("settings.advanced.streamingInsertSaveClipboardLabel")}
        description={t("settings.advanced.streamingInsertSaveClipboardDesc")}
        checked={!!prefs.streamingInsertSaveClipboard}
        onToggle={() => void savePrefs({ ...prefs, streamingInsertSaveClipboard: !prefs.streamingInsertSaveClipboard })}
      />
    </div>
  );
}
