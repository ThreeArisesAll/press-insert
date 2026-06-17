import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import type { ThemeMode, WindowBehavior, AiEngineConfig } from "../../types";
import { emitSettingsSyncEvent } from "../../constants/settingsEvents";
import { UserGuide, KeyIcon, CrownIcon, Folder } from "../Icon";
import ModalTemplate, { ModalButton, ModalSection } from "./common/ModalTemplate";
import { detectOS } from "../WindowChrome";
import { useI18n, SUPPORTED_LOCALES } from "../../i18n";
import { playSound } from "../../utils/sound";
import packageJson from "../../../package.json";
import { isTauri } from "../../lib/ipc";
import { RecordingInput } from "./settings/components/RecordingInput";
import { Autostart, autostartIsEnabled } from "./settings/components/Autostart";
import { Shortcuts } from "./settings/components/Shortcuts";
import { OutputLanguage } from "./settings/components/OutputLanguage";
import { ProvidersSection } from "./settings/components/ProvidersSection";
import { MacosPermissions } from "./settings/components/MacosPermissions";
import { DataStorage } from "./settings/components/DataStorage";
import { LocalModel } from "./settings/components/LocalModel";
import { DebugTools } from "./settings/components/DebugTools";

import { Overview } from "../../pages/Overview";
import { History } from "../../pages/History";
import { Vocab } from "../../pages/Vocab";
import { Style } from "../../pages/Style";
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
  { id: "general", labelKey: "settings.behavior" },
  { id: "quickInsert", labelKey: "settings.quickInsert" },
  { id: "voice", labelKey: "settings.voice" },
  { id: "aiActions", labelKey: "settings.aiEngine" },
  { id: "data", labelKey: "settings.dataManagement" },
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

  // --- Store reads ---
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

  // --- Desktop settings ---

  // --- Hotkey settings (startMinimized) ---
  const { prefs: hotkeyPrefs, updatePrefs: saveHotkeyPrefs } = useHotkeySettings();

  // --- Autostart state (for conditional startMinimized) ---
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

  // Listen for autostart:changed events from Autostart to update state immediately
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: Event) => {
      setAutostartEnabled((e as CustomEvent<{ enabled: boolean }>).detail.enabled);
    };
    window.addEventListener("autostart:changed", handler);
    return () => window.removeEventListener("autostart:changed", handler);
  }, [isOpen]);

  // --- AI engine config ---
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

  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<SettingsTabId>("general");

  const [validationLoadingId, setValidationLoadingId] = useState<string | null>(null);

  const [validationMessages, setValidationMessages] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isOpen) return;

    setDraftConfig({
      ...aiEngineConfig,
      custom_functions: normalizeCustomAiActionsAuthoringState(aiEngineConfig.custom_functions),
    });
    setValidationMessages({});
    setValidationLoadingId(null);
  }, [isOpen, aiEngineConfig]);

  useEffect(() => {
    if (!isOpen) return;

    const timer = setTimeout(() => {
      handleAiEngineConfigChange(draftConfig);
    }, 250);

    return () => clearTimeout(timer);
  }, [draftConfig, isOpen, handleAiEngineConfigChange]);

  /**
   * Dismiss close (Escape / X / overlay) — persist draft but play no success sound.
   * The cancel sound is handled by ModalTemplate's handleOpenChange.
   */
  const handleDismiss = useCallback(() => {
    handleAiEngineConfigChange(draftConfig);
    onClose();
    emitSettingsSyncEvent();
  }, [handleAiEngineConfigChange, draftConfig, onClose]);

  /**
   * Intentional close (Close button) — persist draft and play success sound.
   */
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
        <div className="border-t border-border/20 px-6 py-4">
          <h3 className="sr-only">{t("settings.helpAndLicense")}</h3>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <ModalButton
              type="button"
              variant="secondary"
              fullWidth={false}
              className="text-xs justify-start"
              onClick={handleOpenUserGuideFromSettings}
            >
              <UserGuide className="h-4 w-4" />v{APP_VERSION} {t("settings.userGuide")}
            </ModalButton>
            <div className="flex items-center gap-3">
              <div className="min-w-0 text-right">
                <p className="text-sm text-foreground">{t("settings.licenseStatus")}</p>
                <p className="text-xs text-foreground-variant mt-1">
                  {isPro ? t("settings.proActive") : t("settings.freePlan")}
                </p>
              </div>
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="min-w-[128px] shrink-0 whitespace-nowrap px-3 py-2 gap-1 text-xs leading-none !rounded-sm"
                onClick={handleOpenLicenseManagerFromSettings}
              >
                {isPro ?
                  <CrownIcon className="h-4 w-4" />
                : <KeyIcon className="h-4 w-4" />}
                {isPro ? t("settings.viewLicense") : t("settings.activatePro")}
              </ModalButton>
            </div>
          </div>
        </div>
      }
    >
      <div role="tablist" className="flex shrink-0 gap-1 border-b border-border/20 px-6">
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
              className={`px-3 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
                active ?
                  "border-foreground text-foreground"
                : "border-transparent text-foreground-variant hover:text-foreground"
              }`}
            >
              {t(tab.labelKey)}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`tabpanel-${activeTab}`}
        aria-labelledby={`tab-${activeTab}`}
        className="flex-1 overflow-y-auto p-6 space-y-4"
      >
        {activeTab === "general" && (
          <ModalSection className={STYLES.section}>
            <h3 className="text-sm font-semibold text-foreground">{t("settings.behavior")}</h3>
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
            <h3 className="text-sm font-semibold text-foreground">{t("settings.quickInsert")}</h3>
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
            <h3 className="text-sm font-semibold text-foreground">{t("settings.voice")}</h3>
            <MacosPermissions />
            <RecordingInput />
            <Shortcuts />
            <OutputLanguage />
            <ProvidersSection />
            <DataStorage />
            <LocalModel />
            <DebugTools />
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.overview")}</p>
                <p className="mt-1 text-xs text-foreground-variant">{t("overview.title")}</p>
              </div>
              <Overview hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.history")}</p>
                <p className="mt-1 text-xs text-foreground-variant">{t("history.title")}</p>
              </div>
              <History hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.vocab")}</p>
                <p className="mt-1 text-xs text-foreground-variant">{t("vocab.title")}</p>
              </div>
              <Vocab hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.style")}</p>
                <p className="mt-1 text-xs text-foreground-variant">{t("style.pack.title")}</p>
              </div>
              <Style hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.translation")}</p>
                <p className="mt-1 text-xs text-foreground-variant">{t("translation.title")}</p>
              </div>
              <Translation hideHeader />
            </div>
            <div className={STYLES.aiCard}>
              <div>
                <p className="text-sm font-semibold text-foreground">{t("nav.selectionAsk")}</p>
                <p className="mt-1 text-xs text-foreground-variant">{t("selectionAsk.title")}</p>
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
              editingProviderId={editingProviderId}
              onEditingProviderIdChange={setEditingProviderId}
              validationLoadingId={validationLoadingId}
              onValidationLoadingIdChange={setValidationLoadingId}
              validationMessages={validationMessages}
              onValidationMessagesChange={setValidationMessages}
            />

            <AiActionParams config={draftConfig} onConfigChange={setDraftConfig} />

            <AiActionSystemPrompts config={draftConfig} onConfigChange={setDraftConfig} />

            <CustomAiActions config={draftConfig} onConfigChange={setDraftConfig} />
          </ModalSection>
        )}

        {activeTab === "data" && (
          <ModalSection className={STYLES.section}>
            <h3 className="text-sm font-semibold text-foreground">{t("settings.dataManagement")}</h3>
            <div className="grid grid-cols-1">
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
      </div>
    </ModalTemplate>
  );
};

export default SettingsCenterModal;
