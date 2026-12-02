import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import type {
  ThemeMode,
  WindowBehavior,
  AiEngineConfig,
  AiEngineConfigPersistence,
  AiProviderConfig,
  AiValidateProviderResult,
} from "../../types";
import {
  UserGuide,
  KeyIcon,
  CrownIcon,
  Ladybug,
  BehaviorIcon,
  QuickInsertIcon,
  VoiceIcon,
  AiActionsIcon,
} from "../Icon";
import ModalTemplate, { ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import { detectOS } from "../../lib/detectOS";
import { useI18n, SUPPORTED_LOCALES } from "../../i18n";
import { playSound } from "../../utils/sound";
import packageJson from "../../../package.json";
import { isTauri, openExternal } from "../../api";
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
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useQuickSettingsBarVisible,
  useUIActions,
} from "../../store";
import { MAX_MULTI_TOKEN_SEPARATOR_LENGTH, MAX_MULTI_TOKEN_SENTENCE_END_LENGTH } from "../../constants/limits";
import { separatorToDisplay, commitSeparatorInput } from "../../utils/multiTokenInsertText";
import { VoiceInputUnavailableNotice } from "../VoiceInputUnavailable";
import { VOICE_INPUT_AVAILABLE } from "../../lib/voiceInputAvailability";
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
  aiEngineConfig: AiEngineConfig;
  aiConfigPersistence: AiEngineConfigPersistence;
  isAiEngineConfigLoaded: boolean;
  onAiEngineConfigChange: (config: AiEngineConfig) => void;
  onValidateAiProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;
  isOpen: boolean;
  onClose: () => void;
  onOpenImportExportWizard: () => void;
  onOpenUserGuide: () => void;
  onOpenLicenseManager: () => void;
}

export const SettingsCenterModal: React.FC<SettingsCenterModalProps> = ({
  aiEngineConfig,
  aiConfigPersistence,
  isAiEngineConfigLoaded,
  onAiEngineConfigChange,
  onValidateAiProvider,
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

  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const soundEnabled = useSoundEnabled();
  const quickSettingsBarVisible = useQuickSettingsBarVisible();
  const { setTheme, setWindowBehavior, setContentItemTooltipEnabled, setSoundEnabled, setQuickSettingsBarVisible } =
    useUIActions();
  const { prefs: hotkeyPrefs, error: prefsError, updatePrefs: saveHotkeyPrefs } = useHotkeySettings();
  const [rapidDraft, setRapidDraft] = useState<{ enabled: boolean; separator: string; sentenceEnd: string } | null>(
    null,
  );
  const [rapidSaving, setRapidSaving] = useState(false);
  const rapidRules = rapidDraft ?? hotkeyPrefs?.rapidRules ?? { enabled: true, separator: " ", sentenceEnd: "" };
  const {
    enabled: autoAppendMultiTokenSpace,
    separator: multiTokenSeparator,
    sentenceEnd: multiTokenSentenceEnd,
  } = rapidRules;
  const updateRapidDraft = (change: Partial<typeof rapidRules>) =>
    setRapidDraft((current) => ({
      ...(current ?? hotkeyPrefs?.rapidRules ?? { enabled: true, separator: " ", sentenceEnd: "" }),
      ...change,
    }));
  const setAutoAppendMultiTokenSpace = (enabled: boolean) => updateRapidDraft({ enabled });
  const setMultiTokenSeparator = (separator: string) => updateRapidDraft({ separator });
  const setMultiTokenSentenceEnd = (sentenceEnd: string) => updateRapidDraft({ sentenceEnd });
  const saveRapidRules = async () => {
    setRapidSaving(true);
    const draft = rapidRules;
    const saved = await saveHotkeyPrefs({ rapidRules: { ...draft, separator: commitSeparatorInput(draft.separator) } });
    if (saved) setRapidDraft((current) => (current === draft ? null : current));
    setRapidSaving(false);
  };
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
  const [activeTab, setActiveTab] = useState<SettingsTabId>("general");
  const editorConfig = useMemo(
    () => ({
      ...aiEngineConfig,
      custom_functions: normalizeCustomAiActionsAuthoringState(aiEngineConfig.custom_functions),
    }),
    [aiEngineConfig],
  );

  const handleEditorConfigChange = useCallback(
    (config: AiEngineConfig) => {
      if (isAiEngineConfigLoaded) onAiEngineConfigChange(config);
    },
    [isAiEngineConfigLoaded, onAiEngineConfigChange],
  );

  const handleSaveAndClose = useCallback(() => {
    playSound("/sounds/success-3.mp3");
    markSuccess();
    onClose();
  }, [onClose, markSuccess]);

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      successRef={successRef}
      onCloseButtonClick={handleSaveAndClose}
      fullscreen
      title={t("settings.title")}
      onEscapeKeyDown={(e) => {
        if (isAnyShortcutRecording()) e.preventDefault();
      }}
      footer={
        <div className="border-t border-border/20 p-4">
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
                onClick={() => openExternal("https://pressinsert.threeaa.com/bug-report")}
              >
                <Ladybug className="h-4 w-4" />
                {t("modal.about.bugReport")}
              </ModalButton>
            </div>
            <p className="text-xs text-foreground-variant">
              &copy; {new Date().getFullYear()} ThreeAA LLC. {t("settings.allRightsReserved")}
            </p>
          </div>
        </div>
      }
    >
      <div role="tablist" className="flex shrink-0 justify-center gap-4 border-b border-border/20">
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
              className={`flex items-center gap-1.5 pb-2 text-xs font-semibold transition-colors duration-200 border-b-2 ${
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
        className="flex-1 overflow-y-auto p-4 space-y-4"
      >
        {prefsError && (
          <div role="alert" className="text-xs text-destructive">
            {prefsError}
          </div>
        )}
        {activeTab === "general" && (
          <ModalSection>
            <Autostart />
            {hotkeyPrefs && (
              <Switch
                title={t("settings.recording.startMinimizedLabel")}
                description={t("settings.recording.startMinimizedDesc")}
                checked={hotkeyPrefs.startMinimized}
                onToggle={() => saveHotkeyPrefs({ startMinimized: !hotkeyPrefs.startMinimized })}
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
            <div className={`${STYLES.aiCard} space-y-4`}>
              <SectionTitle>{t("settings.multiTokenSeparatorGroupTitle")}</SectionTitle>
              <div className="space-y-4">
                <Switch
                  title={t("settings.autoSpace")}
                  description={t("settings.autoSpaceDesc")}
                  checked={autoAppendMultiTokenSpace}
                  onToggle={() => setAutoAppendMultiTokenSpace(!autoAppendMultiTokenSpace)}
                  className="!bg-background"
                />
                <div className="grid grid-cols-2 items-center rounded-xl bg-background p-4 gap-2">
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
                    className={`${STYLES.aiInput} w-full font-mono`}
                    aria-label={t("settings.multiTokenSeparatorLabel")}
                  />
                </div>
                <div className="grid grid-cols-2 items-center rounded-xl bg-background p-4 gap-2">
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
                    className={`${STYLES.aiInput} w-full font-mono`}
                    aria-label={t("settings.multiTokenSentenceEndLabel")}
                  />
                </div>
              </div>
            </div>
            {prefsError && (
              <p role="alert" className="text-xs text-destructive">
                {prefsError}
              </p>
            )}
            <button
              type="button"
              disabled={rapidSaving || !hotkeyPrefs || !rapidDraft}
              onClick={() => void saveRapidRules()}
            >
              {t("common.save")}
            </button>
            <LibraryContentOverview onOpenImportExportWizard={onOpenImportExportWizard} />
          </ModalSection>
        )}

        {activeTab === "voice" &&
          (VOICE_INPUT_AVAILABLE ?
            <ModalSection>
              <MacosPermissions />
              <RecordingInputOutput />
              <Providers />
              <div className={`${STYLES.aiCard} space-y-4`}>
                <SectionTitle>{t("nav.translation")}</SectionTitle>
                <Translation />
              </div>
              <div className={`${STYLES.aiCard} space-y-4`}>
                <SectionTitle>{t("nav.SelectionQa")}</SectionTitle>
                <SelectionQa />
              </div>
              <div className={`${STYLES.aiCard} space-y-4`}>
                <SectionTitle>{t("nav.overview")}</SectionTitle>
                <Overview />
              </div>
              <div className={`${STYLES.aiCard} space-y-4`}>
                <SectionTitle>{t("nav.history")}</SectionTitle>
                <History />
              </div>
              <div className={`${STYLES.aiCard} space-y-4`}>
                <SectionTitle>{t("nav.vocab")}</SectionTitle>
                <Vocab />
              </div>
              <DataStorage />
              <DebugTools />
            </ModalSection>
          : <ModalSection>
              <div className={STYLES.aiCard}>
                <SectionTitle>{t("settings.voice")}</SectionTitle>
                <VoiceInputUnavailableNotice />
              </div>
            </ModalSection>)}

        {activeTab === "aiActions" && (
          <ModalSection>
            <div className="flex items-center gap-3 text-sm" role={aiConfigPersistence.error ? "alert" : "status"}>
              <span className={aiConfigPersistence.error ? "text-destructive" : "text-muted-foreground"}>
                {aiConfigPersistence.error ??
                  t(
                    {
                      loading: "common.loading",
                      saved: "common.saved",
                      pending: "common.unsaved",
                      saving: "common.saving",
                      error: "common.operationFailed",
                    }[aiConfigPersistence.status],
                  )}
              </span>
              {aiConfigPersistence.status === "error" && (
                <ModalButton fullWidth={false} className="text-xs" onClick={aiConfigPersistence.retry}>
                  {t("common.retry")}
                </ModalButton>
              )}
            </div>
            <fieldset disabled={!isAiEngineConfigLoaded} className="contents">
              <AiActionProviders
                config={editorConfig}
                onConfigChange={handleEditorConfigChange}
                onValidateProvider={onValidateAiProvider}
              />

              <AiActionSystemPrompts config={editorConfig} onConfigChange={handleEditorConfigChange} />

              <AiActionParams config={editorConfig} onConfigChange={handleEditorConfigChange} />

              <CustomAiActions config={editorConfig} onConfigChange={handleEditorConfigChange} />
            </fieldset>
          </ModalSection>
        )}
      </div>
    </ModalTemplate>
  );
};

export default SettingsCenterModal;
