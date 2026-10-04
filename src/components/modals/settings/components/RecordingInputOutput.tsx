import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShortcutRecorder } from "../../../ShortcutRecorder";
import { errorMessage } from "../../../../utils/errors";
import { playRecordStartCue } from "../../../../lib/audioCue";
import { isTauri, listMicrophoneDevices } from "../../../../api";
import type { HotkeyMode, MicrophoneDevice, PasteShortcut } from "../../../../lib/types";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { Microphone } from "./Microphone";
import { LanguageVariants } from "./LanguageVariants";
import { Switch } from "../../ui/Switch";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { Toggle } from "../../ui/Toggle";
import { STYLES } from "../constants";
import { clamp } from "../utils";
import { SectionTitle, SettingRow } from "./shared";
import { EVENT_MICROPHONE_DEVICES_CHANGED } from "../../../../constants/tauriEvents";

export function RecordingInputOutput() {
  const { t } = useTranslation();
  const { prefs, capability, updatePrefs: savePrefs } = useHotkeySettings();
  const [microphoneDevices, setMicrophoneDevices] = useState<MicrophoneDevice[]>([]);
  const [microphoneDevicesLoaded, setMicrophoneDevicesLoaded] = useState(false);
  const [microphoneDevicesError, setMicrophoneDevicesError] = useState<string | null>(null);

  const loadMicrophoneDevices = useCallback(async (signal?: { cancelled: boolean }, showLoading = true) => {
    if (showLoading) {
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
      setMicrophoneDevicesError(errorMessage(err));
      setMicrophoneDevicesLoaded(true);
    }
  }, []);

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
      const stopListening = await listen(EVENT_MICROPHONE_DEVICES_CHANGED, () => {
        void loadMicrophoneDevices(undefined, false);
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

  if (!prefs || !capability) {
    return (
      <div className={STYLES.aiCard}>
        <SectionTitle>{t("settings.recording.title")}</SectionTitle>
        <p className="text-xs text-foreground-variant">{t("common.loading")}</p>
      </div>
    );
  }

  const onPolishContextWindowChange = (raw: string) => {
    const parsed = raw === "" ? 0 : Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) return;
    void savePrefs({ polishContextWindowMinutes: clamp(parsed, 0, 45) });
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
      void savePrefs({ microphoneDeviceName: "" });
    }
  }, [microphoneDevicesLoaded, preferredMicrophoneAvailable, prefs.microphoneDeviceName, savePrefs]);

  return (
    <div className={`${STYLES.aiCard} space-y-4`}>
      <SectionTitle>{t("settings.recording.title")}</SectionTitle>

      <div className={STYLES.aiCardInner}>
        <SettingRow
          label={t("settings.recording.microphoneLabel")}
          description={t("settings.recording.microphoneDesc")}
          contentClassName="justify-end"
        >
          <div className="flex flex-col w-full">
            <Microphone
              devices={microphoneDevices}
              selectedName={effectiveMicrophoneDeviceName}
              onSelect={(name) => void savePrefs({ microphoneDeviceName: name })}
              onOpen={() => {
                void loadMicrophoneDevices(undefined, false);
              }}
            />
            {microphoneDevicesError && (
              <p className="mt-2 text-xs text-destructive">
                {t("settings.recording.microphoneLoadError", { message: microphoneDevicesError })}
              </p>
            )}
          </div>
        </SettingRow>
      </div>

      {/* Trigger mode */}
      <SegmentedControl
        className="!bg-background"
        label={t("settings.recording.modeLabel")}
        description={t("settings.recording.modeDesc")}
        options={modeOptions}
        value={prefs.dictationHotkeyMode}
        onChange={(mode) => void savePrefs({ dictationHotkeyMode: mode })}
      />

      {/* Shortcuts group */}
      <div className={`${STYLES.aiCardInner} space-y-2`}>
        <div>
          <p className="text-xs text-foreground">{t("settings.recording.hotkeyLabel")}</p>
          <div className="mt-2">
            <ShortcutRecorder
              value={prefs.dictationHotkey}
              alignRecordButton
              onSave={async (binding) => {
                if (!(await savePrefs({ dictationHotkey: binding }))) throw new Error("Failed to save shortcut");
              }}
            />
          </div>
        </div>

        <div>
          <p className="text-xs text-foreground">{t("translation.hotkey.title")}</p>
          <div className="mt-2">
            <ShortcutRecorder
              value={prefs.translationHotkey}
              alignRecordButton
              onSave={async (binding) => {
                if (!(await savePrefs({ translationHotkey: binding }))) throw new Error("Failed to save shortcut");
              }}
            />
          </div>
        </div>

        <div>
          <p className="text-xs text-foreground">{t("SelectionQa.hotkey.title")}</p>
          <div className="mt-2">
            <ShortcutRecorder
              value={prefs.qaHotkey}
              alignRecordButton
              onSave={async (binding) => {
                if (!(await savePrefs({ qaHotkey: binding }))) throw new Error("Failed to save shortcut");
              }}
            />
          </div>
        </div>
      </div>

      {/* Mute while recording */}
      <Switch
        className="!bg-background"
        title={t("settings.recording.muteDuringRecordingLabel")}
        description={t("settings.recording.muteDuringRecordingDesc")}
        checked={prefs.muteDuringRecording}
        onToggle={() => void savePrefs({ muteDuringRecording: !prefs.muteDuringRecording })}
      />

      {/* Audio cue */}
      <div className={`${STYLES.aiCardInner} flex items-center justify-between gap-2`}>
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-foreground">{t("settings.recording.audioCueLabel")}</p>
          <p className="text-xs text-foreground-variant">{t("settings.recording.audioCueDesc")}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button type="button" onClick={() => playRecordStartCue()} className={STYLES.aiInlineButton}>
            {t("settings.recording.audioCuePreview")}
          </button>
          <Toggle
            on={prefs.audioCueOnRecord}
            onToggle={() => void savePrefs({ audioCueOnRecord: !prefs.audioCueOnRecord })}
          />
        </div>
      </div>

      <LanguageVariants />

      <div className={STYLES.aiCardInner}>
        <SettingRow
          label={t("settings.recording.polishContextWindowLabel")}
          description={t("settings.recording.polishContextWindowDesc")}
          contentClassName="justify-end"
        >
          <input
            type="number"
            min={0}
            max={45}
            value={prefs.polishContextWindowMinutes}
            onChange={(e) => onPolishContextWindowChange(e.target.value)}
            className={`${STYLES.aiInput} w-full`}
          />
        </SettingRow>
      </div>

      {capability.adapter !== "macEventTap" && (
        <div className={STYLES.aiCardInner}>
          <p className="text-xs text-foreground">{t("settings.recording.pasteShortcutLabel")}</p>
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
                onClick={() => void savePrefs({ pasteShortcut: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {capability.adapter === "windowsLowLevel" && (
        <Switch
          className="!bg-background"
          title={t("settings.recording.allowNonTsfFallbackLabel")}
          description={t("settings.recording.allowNonTsfFallbackDesc")}
          checked={prefs.allowNonTsfInsertionFallback}
          onToggle={() => void savePrefs({ allowNonTsfInsertionFallback: !prefs.allowNonTsfInsertionFallback })}
        />
      )}

      <Switch
        className="!bg-background"
        title={t("settings.advanced.streamingInsertLabel")}
        description={t("settings.advanced.streamingInsertDesc")}
        checked={!!prefs.streamingInsert}
        onToggle={() => void savePrefs({ streamingInsert: !prefs.streamingInsert })}
      />

      <Switch
        className="!bg-background"
        title={t("settings.advanced.streamingInsertSaveClipboardLabel")}
        description={t("settings.advanced.streamingInsertSaveClipboardDesc")}
        checked={!!prefs.streamingInsertSaveClipboard}
        onToggle={() => void savePrefs({ streamingInsertSaveClipboard: !prefs.streamingInsertSaveClipboard })}
      />
    </div>
  );
}
