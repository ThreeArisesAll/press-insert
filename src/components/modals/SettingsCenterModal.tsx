import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import type { ThemeMode, WindowBehavior, AiEngineConfig } from "../../types";
import { emitSettingsSyncEvent } from "../../constants/settingsEvents";
import { UserGuide, KeyIcon, CrownIcon, Folder } from "../Icon";
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from "./common/ModalTemplate";
import { detectOS } from "../WindowChrome";
import { useI18n, SUPPORTED_LOCALES } from "../../i18n";
import { playSound } from "../../utils/sound";
import packageJson from "../../../package.json";
import { isTauri } from "../../lib/ipc";
import { RecordingInputSection, AutostartRow, autostartIsEnabled } from "./settings/components/RecordingInputSection";
import { ShortcutsSection } from "./settings/components/ShortcutsSection";
import { OutputLanguageSection } from "./settings/components/OutputLanguageSection";
import { ProvidersSection } from "./settings/components/ProvidersSection";
import { PermissionsSection } from "./settings/components/PermissionsSection";
import { DataStorageSection } from "./settings/components/DataStorageSection";
import { LocalModelSection } from "./settings/components/LocalModelSection";
import { DebugToolsSection } from "./settings/components/DebugToolsSection";

import { AboutSection } from "./settings/components/AboutSection";
import { Collapsible } from "../../pages/Atoms";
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
  SettingsSwitchRow,
  SegmentedControl,
  ProviderConfigSection,
  CustomFunctionsSection,
  SystemPromptsSection,
  AiParamsSection,
  STYLES,
  normalizeCustomFunctionsAuthoringState,
} from "./settings";

const APP_VERSION = packageJson.version;

export interface SettingsCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenImportExportWizard: () => void;
  onOpenUserGuide: () => void;
  onOpenLicenseManager: () => void;
}

function getSegmentButtonClass(isActive: boolean): string {
  const baseClass = "rounded-sm p-2 text-xs uppercase transition-colors duration-200";
  return isActive ?
      `${baseClass} bg-secondary text-foreground`
    : `${baseClass} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`;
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

  // Listen for autostart:changed events from AutostartRow to update state immediately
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

  const [validationLoadingId, setValidationLoadingId] = useState<string | null>(null);

  const [validationMessages, setValidationMessages] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isOpen) return;

    setDraftConfig({
      ...aiEngineConfig,
      custom_functions: normalizeCustomFunctionsAuthoringState(aiEngineConfig.custom_functions),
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
      title={t("settings.title")}
      description={t("settings.title") + " — " + t("settings.behavior")}
      maxWidth="lg"
      className="max-h-[90vh]"
      onEscapeKeyDown={(e) => {
        if (isAnyShortcutRecording()) e.preventDefault();
      }}
    >
      <div className="grid grid-cols-1 gap-4">
        <ModalSection className={STYLES.section}>
          <h3 className="font-semibold text-foreground">{t("settings.behavior")}</h3>
          <AutostartRow />
          {hotkeyPrefs && (
            <SettingsSwitchRow
              title={t("settings.recording.startMinimizedLabel")}
              description={t("settings.recording.startMinimizedDesc")}
              checked={hotkeyPrefs.startMinimized}
              onToggle={() => saveHotkeyPrefs({ ...hotkeyPrefs, startMinimized: !hotkeyPrefs.startMinimized })}
              disabled={!autostartEnabled}
            />
          )}
          <SettingsSwitchRow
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
          <div className={STYLES.panel}>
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
          <SettingsSwitchRow
            title={t("settings.soundEffects")}
            description={t("settings.soundEffectsDesc")}
            checked={soundEnabled}
            onToggle={() => setSoundEnabled(!soundEnabled)}
          />
          <SettingsSwitchRow
            title={t("settings.tooltips")}
            description={t("settings.tooltipsDesc")}
            checked={contentItemTooltipEnabled}
            onToggle={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
          />
        </ModalSection>

        <ModalSection className={STYLES.section}>
          <h3 className="font-semibold text-foreground">{t("settings.quickInsert")}</h3>
          <SettingsSwitchRow
            title={t("settings.autoSpace")}
            description={t("settings.autoSpaceDesc")}
            checked={autoAppendComboSpace}
            onToggle={() => setAutoAppendComboSpace(!autoAppendComboSpace)}
          />
        </ModalSection>

        <ModalSection className={STYLES.section}>
          <h3 className="font-semibold text-foreground">{t("settings.voice")}</h3>
          <PermissionsSection />
          <RecordingInputSection />
          <ShortcutsSection />
          <OutputLanguageSection />
          <ProvidersSection />
          <DataStorageSection />
          <LocalModelSection />
          <DebugToolsSection />
          <div className="rounded-lg border border-border/20 overflow-hidden">
            <Collapsible embedded title={t("nav.overview")} desc={t("overview.title")}>
              <Overview hideHeader />
            </Collapsible>
            <Collapsible embedded title={t("nav.history")} desc={t("history.title")}>
              <History hideHeader />
            </Collapsible>
            <Collapsible embedded title={t("nav.vocab")} desc={t("vocab.title")}>
              <Vocab hideHeader />
            </Collapsible>
            <Collapsible embedded title={t("nav.style")} desc={t("style.pack.title")}>
              <Style hideHeader />
            </Collapsible>
            <Collapsible embedded title={t("nav.translation")} desc={t("translation.title")}>
              <Translation hideHeader />
            </Collapsible>
            <Collapsible embedded title={t("nav.selectionAsk")} desc={t("selectionAsk.title")}>
              <SelectionAsk hideHeader />
            </Collapsible>
          </div>
        </ModalSection>

        <ModalSection className={STYLES.section}>
          <ProviderConfigSection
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

          <AiParamsSection config={draftConfig} onConfigChange={setDraftConfig} />

          <SystemPromptsSection config={draftConfig} onConfigChange={setDraftConfig} />

          <CustomFunctionsSection config={draftConfig} onConfigChange={setDraftConfig} />
        </ModalSection>

        <ModalSection className={STYLES.section}>
          <h3 className="font-semibold text-foreground">{t("settings.dataManagement")}</h3>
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

        <ModalSection className={STYLES.section}>
          <h3 className="font-semibold text-foreground">{t("settings.helpAndLicense")}</h3>
          <ModalButton
            type="button"
            variant="secondary"
            fullWidth={false}
            className={`text-sm w-full justify-start`}
            onClick={handleOpenUserGuideFromSettings}
          >
            <UserGuide className="h-4 w-4" />v{APP_VERSION} {t("settings.userGuide")}
          </ModalButton>
          <div className={STYLES.panel}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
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
        </ModalSection>

        <AboutSection />
      </div>

      <ModalActions>
        <ModalButton type="button" variant="surface" onClick={handleSaveAndClose}>
          {t("common.close")}
        </ModalButton>
      </ModalActions>
    </ModalTemplate>
  );
};

export default SettingsCenterModal;
