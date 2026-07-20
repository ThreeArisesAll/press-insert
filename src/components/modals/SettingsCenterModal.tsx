import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import type { ThemeMode, WindowBehavior, AiEngineConfig } from "../../types";
import { UserGuide, KeyIcon, CrownIcon, File, BehaviorIcon, QuickInsertIcon, VoiceIcon, AiActionsIcon } from "../Icon";
import ModalTemplate, { ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import { detectOS } from "../../lib/detectOS";
import { useI18n, SUPPORTED_LOCALES } from "../../i18n";
import { playSound } from "../../utils/sound";
import packageJson from "../../../package.json";
import { isTauri, exportErrorLog } from "../../lib/ipc";
import { RecordingInputOutput } from "./settings/components/RecordingInputOutput";
import { Autostart, autostartIsEnabled } from "./settings/components/Autostart";
import { Providers } from "./settings/components/Providers";
import { MacosPermissions } from "./settings/components/MacosPermissions";
import { DataStorage } from "./settings/components/DataStorage";
import { LibraryContentOverview } from "./settings/components/LibraryContentOverview";
import { DebugTools } from "./settings/components/DebugTools";
import { Overview } from "./settings/components/Overview";
import { History } from "./settings/components/History";
import { Vocab } from "./settings/components/Vocab";
import { Translation } from "./settings/components/Translation";
import { SelectionQa } from "./settings/components/SelectionQa";
import { isAnyShortcutRecording } from "../ShortcutRecorder";
import {
  useTheme,
  useWindowBehavior,
  useIsPro,
  useAutoAppendMultiTokenSpace,
  useMultiTokenSeparator,
  useMultiTokenSentenceEnd,
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useQuickSettingsBarVisible,
  useUIActions,
} from "../../store";
import { MAX_MULTI_TOKEN_SEPARATOR_LENGTH, MAX_MULTI_TOKEN_SENTENCE_END_LENGTH } from "../../constants/limits";
import { separatorToDisplay, commitSeparatorInput } from "../../utils/multiTokenInsertText";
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
import { SectionTitle } from "./settings/components/shared";
import { Switch } from "./ui/Switch";
import { SegmentedControl } from "./ui/SegmentedControl";

const APP_VERSION = packageJson.version;

const SETTINGS_TABS = [
  { id: "general", labelKey: "settings.behavior", Icon: BehaviorIcon },
  { id: "quickInsert", labelKey: "settings.quickInsert", Icon: QuickInsertIcon },
  { id: "voice", labelKey: "settings.voice", Icon: VoiceIcon },
  { id: "aiActions", labelKey: "settings.aiEngine", Icon: AiActionsIcon },
] as const;

type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

export interface SettingsCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenImportExportWizard: () => void;
  onOpenUserGuide: () => void;
  onOpenLicenseManager: () => void;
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
  const autoAppendMultiTokenSpace = useAutoAppendMultiTokenSpace();
  const multiTokenSeparator = useMultiTokenSeparator();
  const multiTokenSentenceEnd = useMultiTokenSentenceEnd();
  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const soundEnabled = useSoundEnabled();
  const quickSettingsBarVisible = useQuickSettingsBarVisible();
  const {
    setTheme,
    setWindowBehavior,
    setAutoAppendMultiTokenSpace,
    setMultiTokenSeparator,
    setMultiTokenSentenceEnd,
    setContentItemTooltipEnabled,
    setSoundEnabled,
    setQuickSettingsBarVisible,
  } = useUIActions();
  const { prefs: hotkeyPrefs, updatePrefs: saveHotkeyPrefs } = useHotkeySettings();
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const autostartEffectId = useRef(0);
  const { markSuccess, successRef } = useModalSuccess();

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
  const isMac = useMemo(() => detectOS() === "mac", []);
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
      { value: "light", label: t("theme.light") },
      { value: "dark", label: t("theme.dark") },
      { value: "system", label: t("theme.system") },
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
  }, [handleAiEngineConfigChange, draftConfig, onClose]);

  const handleSaveAndClose = useCallback(() => {
    handleAiEngineConfigChange(draftConfig);
    playSound("/sounds/success-3.mp3");
    markSuccess();
    onClose();
  }, [handleAiEngineConfigChange, draftConfig, onClose, markSuccess]);

  useEffect(
    () => () => {
      if (logExportTimerRef.current) clearTimeout(logExportTimerRef.current);
    },
    [],
  );

  const scheduleLogExportReset = () => {
    if (logExportTimerRef.current) clearTimeout(logExportTimerRef.current);
    logExportTimerRef.current = window.setTimeout(() => setLogExportStatus("idle"), 4000);
  };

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
      scheduleLogExportReset();
    } catch {
      setLogExportStatus("err");
      scheduleLogExportReset();
    }
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={handleDismiss}
      successRef={successRef}
      onCloseButtonClick={handleSaveAndClose}
      fullscreen
      title={t("settings.title")}
      onEscapeKeyDown={(e) => {
        if (isAnyShortcutRecording()) e.preventDefault();
      }}
      footer={
        <div className="border-t border-border/20 p-4 perfect-flat">
          <div className="flex flex-col items-center space-y-2 md:flex-row md:items-center md:justify-between md:gap-2 md:space-y-0">
            <div className="flex items-center gap-2">
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="text-xs"
                onClick={onOpenUserGuide}
              >
                <UserGuide className="h-4 w-4" />v{APP_VERSION} {t("settings.userGuide")}
              </ModalButton>
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="text-xs"
                onClick={onOpenLicenseManager}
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
                className="text-xs"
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
      <div role="tablist" className="flex shrink-0 justify-center gap-4 border-b border-border/20 perfect-flat">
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
              className={`flex items-center gap-1 pb-2 text-xs font-semibold transition-colors duration-200 border-b-2 ${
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
          <ModalSection>
            <Autostart />
            {hotkeyPrefs && (
              <Switch
                title={t("settings.recording.startMinimizedLabel")}
                description={t("settings.recording.startMinimizedDesc")}
                checked={hotkeyPrefs.startMinimized}
                onToggle={() => saveHotkeyPrefs({ ...hotkeyPrefs, startMinimized: !hotkeyPrefs.startMinimized })}
                disabled={!autostartEnabled}
              />
            )}
            <Switch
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
              <p className="text-xs text-foreground">{t("settings.language.title")}</p>
              <p className="mt-1 text-xs text-foreground-variant">{t("settings.language.desc")}</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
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
                      className={
                        locale === loc ?
                          `${STYLES.segmentButton} bg-secondary text-foreground`
                        : `${STYLES.segmentButton} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`
                      }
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
            <Switch
              title={t("settings.soundEffects")}
              description={t("settings.soundEffectsDesc")}
              checked={soundEnabled}
              onToggle={() => setSoundEnabled(!soundEnabled)}
            />
            <Switch
              title={t("settings.tooltips")}
              description={t("settings.tooltipsDesc")}
              checked={contentItemTooltipEnabled}
              onToggle={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
            />
          </ModalSection>
        )}

        {activeTab === "quickInsert" && (
          <ModalSection>
            <div className={STYLES.aiCard}>
              <p className="text-xs font-semibold text-foreground mb-4">
                {t("settings.multiTokenSeparatorGroupTitle")}
              </p>
              <div className="space-y-4">
                <Switch
                  title={t("settings.autoSpace")}
                  description={t("settings.autoSpaceDesc")}
                  checked={autoAppendMultiTokenSpace}
                  onToggle={() => setAutoAppendMultiTokenSpace(!autoAppendMultiTokenSpace)}
                  className="!bg-background"
                />
                <div className="flex items-center justify-between rounded-xl bg-background p-4 gap-2 perfect-flat">
                  <div className="min-w-0">
                    <p className="text-xs text-foreground">{t("settings.multiTokenSeparatorLabel")}</p>
                    <p className="text-xs text-foreground-variant mt-1">{t("settings.multiTokenSeparatorHint")}</p>
                  </div>
                  <input
                    type="text"
                    placeholder={t("settings.multiTokenSeparatorPlaceholder")}
                    value={separatorToDisplay(multiTokenSeparator)}
                    maxLength={MAX_MULTI_TOKEN_SEPARATOR_LENGTH}
                    disabled={!autoAppendMultiTokenSpace}
                    onChange={(e) => setMultiTokenSeparator(e.target.value)}
                    onBlur={(e) => setMultiTokenSeparator(commitSeparatorInput(e.target.value))}
                    className={`${STYLES.aiInput} max-w-48 font-mono`}
                    aria-label={t("settings.multiTokenSeparatorLabel")}
                  />
                </div>
                <div className="flex items-center justify-between rounded-xl bg-background p-4 gap-2 perfect-flat">
                  <div className="min-w-0">
                    <p className="text-xs text-foreground">{t("settings.multiTokenSentenceEndLabel")}</p>
                    <p className="text-xs text-foreground-variant mt-1">{t("settings.multiTokenSentenceEndHint")}</p>
                  </div>
                  <input
                    type="text"
                    placeholder={t("settings.multiTokenSentenceEndPlaceholder")}
                    value={multiTokenSentenceEnd}
                    maxLength={MAX_MULTI_TOKEN_SENTENCE_END_LENGTH}
                    disabled={!autoAppendMultiTokenSpace}
                    onChange={(e) => setMultiTokenSentenceEnd(e.target.value)}
                    className={`${STYLES.aiInput} max-w-48 font-mono`}
                    aria-label={t("settings.multiTokenSentenceEndLabel")}
                  />
                </div>
              </div>
            </div>
            <LibraryContentOverview onOpenImportExportWizard={onOpenImportExportWizard} />
          </ModalSection>
        )}

        {activeTab === "voice" && (
          <ModalSection>
            <MacosPermissions />
            <RecordingInputOutput />
            <Providers />
            <div className={STYLES.aiCard}>
              <SectionTitle className="!mb-4">{t("nav.translation")}</SectionTitle>
              <Translation />
            </div>
            <div className={STYLES.aiCard}>
              <SectionTitle className="!mb-4">{t("nav.SelectionQa")}</SectionTitle>
              <SelectionQa />
            </div>
            <div className={STYLES.aiCard}>
              <SectionTitle className="!mb-4">{t("nav.overview")}</SectionTitle>
              <Overview />
            </div>
            <div className={STYLES.aiCard}>
              <SectionTitle className="!mb-4">{t("nav.history")}</SectionTitle>
              <History />
            </div>
            <div className={STYLES.aiCard}>
              <SectionTitle className="!mb-4">{t("nav.vocab")}</SectionTitle>
              <Vocab />
            </div>
            <DataStorage />
            <DebugTools />
          </ModalSection>
        )}

        {activeTab === "aiActions" && (
          <ModalSection>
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
      </div>
    </ModalTemplate>
  );
};

export default SettingsCenterModal;
