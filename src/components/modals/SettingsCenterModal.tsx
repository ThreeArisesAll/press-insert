import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import type { ThemeMode, WindowBehavior, AiEngineConfig } from "../../types";
import { emitSettingsSyncEvent } from "../../constants/settingsEvents";
import {
  UserGuide,
  KeyIcon,
  CrownIcon,
  Folder,
  File,
  BehaviorIcon,
  QuickInsertIcon,
  VoiceIcon,
  AiActionsIcon,
  DatabaseIcon,
  WrenchIcon,
} from "../Icon";
import ModalTemplate, { ModalButton, ModalSection } from "./common/ModalTemplate";
import { detectOS } from "../WindowChrome";
import { useI18n, SUPPORTED_LOCALES } from "../../i18n";
import { playSound } from "../../utils/sound";
import packageJson from "../../../package.json";
import { isTauri, exportErrorLog } from "../../lib/ipc";
import { RecordingInput } from "./settings/components/RecordingInput";
import { Autostart, autostartIsEnabled } from "./settings/components/Autostart";
import { Providers } from "./settings/components/Providers";
import { MacosPermissions } from "./settings/components/MacosPermissions";
import { DataStorage } from "./settings/components/DataStorage";
import { DebugTools } from "./settings/components/DebugTools";
import { Overview } from "../../pages/Overview";
import { History } from "../../pages/History";
import { Vocab } from "../../pages/Vocab";
import { Translation } from "../../pages/Translation";
import { SelectionAsk } from "../../pages/SelectionAsk";
import { isAnyShortcutRecording } from "../ShortcutRecorder";
import {
  useTheme,
  useWindowBehavior,
  useIsPro,
  useAutoAppendComboSpace,
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useQuickSettingsBarVisible,
  useUIActions,
} from "../../store";
import { useAiEngineConfig } from "../../hooks/useAiEngineConfig";
import { useHotkeySettings } from "../../state/HotkeySettingsContext";
import {
  AiActionProviders,
  CustomAiActions,
  AiActionSystemPrompts,
  AiActionParams,
  STYLES,
  normalizeCustomAiActionsAuthoringState,
} from "./settings";
import { SettingsSwitch } from "../ui/SettingsSwitch";
import { SegmentedControl } from "../ui/SegmentedControl";

const APP_VERSION = packageJson.version;

const SETTINGS_TABS = [
  { id: "general", labelKey: "settings.behavior", Icon: BehaviorIcon },
  { id: "quickInsert", labelKey: "settings.quickInsert", Icon: QuickInsertIcon },
  { id: "voice", labelKey: "settings.voice", Icon: VoiceIcon },
  { id: "aiActions", labelKey: "settings.aiEngine", Icon: AiActionsIcon },
  { id: "data", labelKey: "settings.dataManagement", Icon: DatabaseIcon },
  { id: "debug", labelKey: "settings.debugTab", Icon: WrenchIcon },
] as const;

type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

export interface SettingsCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenImportExportWizard: () => void;
  onOpenUserGuide: () => void;
  onOpenLicenseManager: () => void;
}

function getSegmentButtonClass(isActive: boolean): string {
  return isActive ?
      `${STYLES.segmentButton} bg-secondary text-foreground`
    : `${STYLES.segmentButton} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`;
}

export const SettingsCenterModal: React.FC<SettingsCenterModalProps> = ({
  isOpen,
  onClose,
  onOpenImportExportWizard,
  onOpenUserGuide,
  onOpenLicenseManager,
}) => {
  const { t, locale, setLocale } = useI18n();
  const theme = useTheme();
  const windowBehavior = useWindowBehavior();
  const isPro = useIsPro();
  const autoAppendComboSpace = useAutoAppendComboSpace();
  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const soundEnabled = useSoundEnabled();
  const quickSettingsBarVisible = useQuickSettingsBarVisible();
  const {
    setTheme,
    setWindowBehavior,
    setAutoAppendComboSpace,
    setContentItemTooltipEnabled,
    setSoundEnabled,
    setQuickSettingsBarVisible,
  } = useUIActions();
  const { prefs: hotkeyPrefs, updatePrefs: saveHotkeyPrefs } = useHotkeySettings();
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const autostartEffectId = useRef(0);

  useEffect(() => {
    if (!isOpen || !isTauri) {
      setAutostartEnabled(false);
      return;
    }
    const effectId = ++autostartEffectId.current;
    autostartIsEnabled()
      .then((v: boolean) => {
        if (effectId === autostartEffectId.current) {
          setAutostartEnabled(v);
        }
      })
      .catch(() => {
        if (effectId === autostartEffectId.current) {
          setAutostartEnabled(false);
        }
      });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: Event) => {
      setAutostartEnabled((e as CustomEvent<{ enabled: boolean }>).detail.enabled);
    };
    window.addEventListener("autostart:changed", handler);
    return () => window.removeEventListener("autostart:changed", handler);
  }, [isOpen]);

  const { aiEngineConfig, handleAiEngineConfigChange, handleValidateAiProvider } = useAiEngineConfig();
  const isMac = useMemo(() => navigator.platform.toUpperCase().indexOf("MAC") >= 0, []);
  const os = useMemo(() => detectOS(), []);
  const windowBehaviorOptions = useMemo((): Array<{ value: WindowBehavior; label: string }> => {
    const options: Array<{ value: WindowBehavior; label: string }> = [
      { value: "normal", label: t("windowBehavior.normal") },
      { value: "always-on-top", label: t("windowBehavior.alwaysOnTop") },
    ];
    if (!isMac) {
      options.splice(1, 0, { value: "minimize", label: t("windowBehavior.minimizeToTray") });
    }
    return options;
  }, [t, isMac]);
  const themeOptions = useMemo(
    (): Array<{ value: ThemeMode; label: string }> => [
      { value: "system", label: t("theme.system") },
      { value: "dark", label: t("theme.dark") },
      { value: "light", label: t("theme.light") },
    ],
    [t],
  );
  const [draftConfig, setDraftConfig] = useState<AiEngineConfig>(aiEngineConfig);
  const [activeTab, setActiveTab] = useState<SettingsTabId>("general");
  const [logExportStatus, setLogExportStatus] = useState<"idle" | "busy" | "ok" | "err">("idle");
  const logExportTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    setDraftConfig({
      ...aiEngineConfig,
      custom_functions: normalizeCustomAiActionsAuthoringState(aiEngineConfig.custom_functions),
    });
  }, [isOpen, aiEngineConfig]);

  useEffect(() => {
    if (!isOpen) return;

    const timer = setTimeout(() => {
      handleAiEngineConfigChange(draftConfig);
    }, 250);

    return () => clearTimeout(timer);
  }, [draftConfig, isOpen, handleAiEngineConfigChange]);

  const handleDismiss = useCallback(() => {
    handleAiEngineConfigChange(draftConfig);
    onClose();
    emitSettingsSyncEvent();
  }, [handleAiEngineConfigChange, draftConfig, onClose]);

  const handleSaveAndClose = useCallback(() => {
    handleAiEngineConfigChange(draftConfig);
    playSound("/sounds/success-3.mp3");
    onClose();
    emitSettingsSyncEvent();
  }, [handleAiEngineConfigChange, draftConfig, onClose]);

  const handleOpenJsonWizard = () => {
    onOpenImportExportWizard();
  };

  const handleOpenUserGuideFromSettings = () => {
    onOpenUserGuide();
  };

  const handleOpenLicenseManagerFromSettings = () => {
    onOpenLicenseManager();
  };

  useEffect(
    () => () => {
      if (logExportTimerRef.current) clearTimeout(logExportTimerRef.current);
    },
    [],
  );

  const handleExportErrorLog = async () => {
    setLogExportStatus("busy");
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const target = await exportErrorLog(`press-insert-${ts}.log`);
      if (target == null) {
        setLogExportStatus("idle");
        return;
      }
      setLogExportStatus("ok");
      if (logExportTimerRef.current) clearTimeout(logExportTimerRef.current);
      logExportTimerRef.current = window.setTimeout(() => setLogExportStatus("idle"), 4000);
    } catch {
      setLogExportStatus("err");
      if (logExportTimerRef.current) clearTimeout(logExportTimerRef.current);
      logExportTimerRef.current = window.setTimeout(() => setLogExportStatus("idle"), 4000);
    }
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={handleDismiss}
      onCloseButtonClick={handleSaveAndClose}
      fullscreen
      title={t("settings.title")}
      description={t("settings.title")}
      onEscapeKeyDown={(e) => {
        if (isAnyShortcutRecording()) e.preventDefault();
      }}
      footer={
        <div className="border-t border-border/20 p-4 perfect-flat">
          <h3 className="sr-only">{t("settings.helpAndLicense")}</h3>
          <div className="flex flex-col items-center space-y-2 md:flex-row md:items-center md:justify-between md:gap-2 md:space-y-0">
            <div className="flex items-center gap-2">
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="text-xs justify-start"
                onClick={handleOpenUserGuideFromSettings}
              >
                <UserGuide className="h-4 w-4" />v{APP_VERSION} {t("settings.userGuide")}
              </ModalButton>
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="text-xs justify-start"
                onClick={handleOpenLicenseManagerFromSettings}
              >
                {isPro ?
                  <CrownIcon className="h-4 w-4" />
                : <KeyIcon className="h-4 w-4" />}
                {isPro ? t("settings.viewLicense") : t("settings.activatePro")}
              </ModalButton>
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="text-xs justify-start"
                onClick={handleExportErrorLog}
                disabled={logExportStatus === "busy"}
              >
                <File className="h-4 w-4" />
                {logExportStatus === "busy" ?
                  t("modal.about.exporting")
                : logExportStatus === "ok" ?
                  t("modal.about.exportSuccess")
                : logExportStatus === "err" ?
                  t("modal.about.exportFailed")
                : t("modal.about.exportErrorLog")}
              </ModalButton>
            </div>
            <p className="text-xs text-foreground-variant">
              &copy; {new Date().getFullYear()} ThreeAA LLC. {t("settings.allRightsReserved")}
            </p>
          </div>
        </div>
      }
    >
      <div role="tablist" className="flex shrink-0 justify-center gap-4 border-b border-border/20 px-4">
        {SETTINGS_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`tabpanel-${tab.id}`}
              id={`tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1 px-0 py-2 text-sm font-semibold transition-colors duration-200 border-b-2 ${
                active ?
                  "border-primary text-foreground"
                : "border-transparent text-foreground-variant hover:text-primary"
              }`}
            >
              <tab.Icon className="h-4 w-4" />
              {t(tab.labelKey)}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`tabpanel-${activeTab}`}
        aria-labelledby={`tab-${activeTab}`}
        className="flex-1 overflow-y-auto p-4 perfect-flat space-y-4"
      >
        {activeTab === "general" && (
          <ModalSection className={STYLES.section}>
            <Autostart />
            {hotkeyPrefs && (
              <SettingsSwitch
                title={t("settings.recording.startMinimizedLabel")}
                description={t("settings.recording.startMinimizedDesc")}
                checked={hotkeyPrefs.startMinimized}
                onToggle={() => saveHotkeyPrefs({ ...hotkeyPrefs, startMinimized: !hotkeyPrefs.startMinimized })}
                disabled={!autostartEnabled}
              />
            )}
            <SettingsSwitch
              title={t("settings.quickSettingsBarVisible")}
              description={t("settings.quickSettingsBarVisibleDesc")}
              checked={quickSettingsBarVisible}
              onToggle={() => setQuickSettingsBarVisible(!quickSettingsBarVisible)}
            />
            <SegmentedControl
              label={t("settings.theme")}
              description={t("settings.themeDesc")}
              options={themeOptions}
              value={theme}
              onChange={setTheme}
            />
            <div className={STYLES.aiCard}>
              <p className="text-sm text-foreground">{t("settings.language.title")}</p>
              <p className="mt-2 text-xs text-foreground-variant">{t("settings.language.desc")}</p>
              <div className="mt-4 grid grid-cols-3 gap-2">
                {SUPPORTED_LOCALES.map((loc) => ({
                  loc,
                  labelKey: `settings.language.${
                    loc === "zh-CN" ? "zh"
                    : loc === "zh-TW" ? "zhTW"
                    : loc
                  }`,
                }))
                  .sort((a, b) => t(a.labelKey).localeCompare(t(b.labelKey), "en"))
                  .map(({ loc, labelKey }) => (
                    <button
                      key={loc}
                      type="button"
                      className={getSegmentButtonClass(locale === loc)}
                      onClick={() => setLocale(loc)}
                    >
                      {t(labelKey)}
                    </button>
                  ))}
              </div>
            </div>
            <SegmentedControl
              label={t("settings.windowMode")}
              description={t("settings.windowModeDesc")}
              options={windowBehaviorOptions}
              value={windowBehavior}
              onChange={setWindowBehavior}
            />
            <SettingsSwitch
              title={t("settings.soundEffects")}
              description={t("settings.soundEffectsDesc")}
              checked={soundEnabled}
              onToggle={() => setSoundEnabled(!soundEnabled)}
            />
            <SettingsSwitch
              title={t("settings.tooltips")}
              description={t("settings.tooltipsDesc")}
              checked={contentItemTooltipEnabled}
              onToggle={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
            />
          </ModalSection>
        )}

        {activeTab === "quickInsert" && (
          <ModalSection className={STYLES.section}>
            <SettingsSwitch
              title={t("settings.autoSpace")}
              description={t("settings.autoSpaceDesc")}
              checked={autoAppendComboSpace}
              onToggle={() => setAutoAppendComboSpace(!autoAppendComboSpace)}
            />
          </ModalSection>
        )}

        {activeTab === "voice" && (
          <ModalSection className={STYLES.section}>
            <MacosPermissions />
            <RecordingInput />
            <Providers />
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground mb-4">{t("nav.translation")}</p>
              </div>
              <Translation hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground mb-4">{t("nav.selectionAsk")}</p>
              </div>
              <SelectionAsk hideHeader />
            </div>
          </ModalSection>
        )}

        {activeTab === "aiActions" && (
          <ModalSection className={STYLES.section}>
            <AiActionProviders
              config={draftConfig}
              onConfigChange={setDraftConfig}
              onValidateProvider={handleValidateAiProvider}
            />

            <AiActionSystemPrompts config={draftConfig} onConfigChange={setDraftConfig} />

            <AiActionParams config={draftConfig} onConfigChange={setDraftConfig} />

            <CustomAiActions config={draftConfig} onConfigChange={setDraftConfig} />
          </ModalSection>
        )}

        {activeTab === "data" && (
          <ModalSection className={STYLES.section}>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.overview")}</p>
                <p className="mt-2 text-xs text-foreground-variant">{t("overview.title")}</p>
              </div>
              <Overview hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.history")}</p>
                <p className="mt-2 text-xs text-foreground-variant">{t("history.title")}</p>
              </div>
              <History hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.vocab")}</p>
                <p className="mt-2 text-xs text-foreground-variant">{t("vocab.title")}</p>
              </div>
              <Vocab hideHeader />
            </div>
            <DataStorage />
            <div className="grid grid-cols-1 gap-2">
              <ModalButton
                type="button"
                variant="surface"
                fullWidth
                className={STYLES.actionButton}
                onClick={handleOpenJsonWizard}
              >
                <Folder className="h-4 w-4" />
                {t("settings.importExport")}
              </ModalButton>
            </div>
          </ModalSection>
        )}

        {activeTab === "debug" && (
          <ModalSection className={STYLES.section}>
            <DebugTools />
          </ModalSection>
        )}
      </div>
    </ModalTemplate>
  );
};

export default SettingsCenterModal;
