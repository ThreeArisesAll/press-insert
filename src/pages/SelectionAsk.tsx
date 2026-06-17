import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "./Atoms";
import { SavedToast } from "../components/SavedToast";
import { SettingsSwitch } from "../components/ui/SettingsSwitch";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { defaultQaShortcut, formatComboLabel } from "../lib/hotkey";
import type { UserPreferences } from "../lib/types";

type SaveState = "idle" | "saving" | "saved" | "failed";

export function SelectionAsk({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const { prefs, refresh, updatePrefs: savePrefs } = useHotkeySettings();
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveMessage, setSaveMessage] = useState("");
  const statusTimer = useRef<number | null>(null);
  const defaultHotkeyLabel = formatComboLabel(defaultQaShortcut());
  const recordHotkeyLabel = prefs ? formatComboLabel(prefs.dictationHotkey) : "快捷键";

  useEffect(
    () => () => {
      if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
    },
    [],
  );

  const showSaveStatus = (state: SaveState, message: string, temporary = false) => {
    if (statusTimer.current !== null) {
      window.clearTimeout(statusTimer.current);
      statusTimer.current = null;
    }
    setSaveState(state);
    setSaveMessage(message);
    if (temporary) {
      statusTimer.current = window.setTimeout(() => {
        setSaveState("idle");
        setSaveMessage("");
        statusTimer.current = null;
      }, 1600);
    }
  };

  const persistPrefs = async (resolveNext: (current: UserPreferences) => UserPreferences, failureMessage: string) => {
    try {
      await savePrefs(resolveNext);
      showSaveStatus("saved", t("common.saved"), true);
      return true;
    } catch (error) {
      console.error("[selection-ask] failed to save preferences", error);
      showSaveStatus("failed", failureMessage);
      await refresh().catch((refreshError) => {
        console.warn("[selection-ask] failed to refresh preferences after save error", refreshError);
      });
      return false;
    }
  };

  if (!prefs) {
    return (
      <>
        {!hideHeader && <PageHeader title={t("selectionAsk.title")} />}
        <Card>
          <div className="text-xs text-foreground-variant">{t("common.loading")}</div>
        </Card>
      </>
    );
  }

  const onSaveHistoryChange = (qaSaveHistory: boolean) => {
    showSaveStatus("saving", t("common.saving"));
    void persistPrefs((current) => ({ ...current, qaSaveHistory }), t("selectionAsk.save.historySaveFailed"));
  };

  const enabled = prefs.qaHotkey !== null;
  const currentLabel = prefs.qaHotkey ? formatComboLabel(prefs.qaHotkey) : defaultHotkeyLabel;
  const saving = saveState === "saving";

  return (
    <>
      {!hideHeader && <PageHeader title={t("selectionAsk.title")} />}

      <SavedToast saveState={saveState} message={saveMessage} />

      <div className="flex flex-col gap-4">
        <SettingsSwitch
          className="!bg-background !border-0"
          title={t("selectionAsk.history.title")}
          description={t("selectionAsk.history.desc")}
          checked={prefs.qaSaveHistory}
          onToggle={() => onSaveHistoryChange(!prefs.qaSaveHistory)}
          disabled={saving}
        />

        <Card className="!bg-background !border-0">
          <div className="mb-2 text-sm text-foreground">{t("selectionAsk.howto.title")}</div>
          <ol className="text-xs space-y-2 text-foreground-variant">
            <li>- {t("selectionAsk.howto.step1", { hotkey: enabled ? currentLabel : defaultHotkeyLabel })}</li>
            <li>- {t("selectionAsk.howto.step2")}</li>
            <li>- {t("selectionAsk.howto.step3", { recordHotkey: recordHotkeyLabel })}</li>
            <li>- {t("selectionAsk.howto.step4", { recordHotkey: recordHotkeyLabel })}</li>
            <li>- {t("selectionAsk.howto.step5", { hotkey: enabled ? currentLabel : defaultHotkeyLabel })}</li>
          </ol>
        </Card>
      </div>
    </>
  );
}
