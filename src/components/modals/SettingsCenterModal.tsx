/**
 * 设置中心模态框组件
 *
 * 主入口组件，整合所有设置相关的子模块，包括：
 * - 行为设置（启动项、窗口行为、快捷键、音效等）
 * - AI引擎配置（Provider管理、函数绑定、参数设置）
 * - 数据管理（导入/导出）
 * - 帮助与许可管理
 *
 * @component
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ThemeMode, WindowBehavior, PasteHotkeyMode, AiEngineConfig, AiValidateProviderResult } from "../../types";
import { emitSettingsSyncEvent } from "../../constants/settingsEvents";
import { UserGuide, KeyIcon, CrownIcon, Folder } from "../icons";
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from "./common/ModalTemplate";
import { useI18n } from "../../i18n";
import { playSound } from "../../utils/sound";
import packageJson from "../../../package.json";

import {
  SettingsSwitchRow,
  SegmentedControl,
  ProviderConfigSection,
  CustomFunctionsSection,
  SystemPromptsSection,
  AiParamsSection,
  STYLES,
  PASTE_HOTKEY_OPTIONS,
  normalizeCustomFunctionsAuthoringState,
} from "./settings";

const APP_VERSION = packageJson.version;

/**
 * 设置中心模态框组件属性接口
 */
export interface SettingsCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  autoAppendComboSpace: boolean;
  onToggleAutoAppendComboSpace: () => void;
  launchAtStartupEnabled: boolean;
  isLaunchAtStartupAvailable: boolean;
  onToggleLaunchAtStartup: () => void;
  windowBehavior: WindowBehavior;
  onWindowBehaviorChange: (behavior: WindowBehavior) => void;
  pasteHotkeyMode: PasteHotkeyMode;
  onPasteHotkeyModeChange: (mode: PasteHotkeyMode) => void;
  contentItemTooltipEnabled: boolean;
  onToggleContentItemTooltip: () => void;
  soundEnabled: boolean;
  onToggleSoundEnabled: () => void;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  onOpenImportExportWizard: () => void;
  onOpenUserGuide: () => void;
  onOpenLicenseManager: () => void;
  isPro: boolean;
  aiEngineConfig: AiEngineConfig;
  onAiEngineConfigChange: (config: AiEngineConfig) => void;
  onValidateAiProvider: (provider: AiEngineConfig["providers"][0]) => Promise<AiValidateProviderResult>;
}

/**
 * 获取分段按钮样式类名
 * @param isActive 是否为激活状态
 * @returns 样式类名
 */
function getSegmentButtonClass(isActive: boolean): string {
  const baseClass = "rounded-sm p-2 text-xs uppercase transition-colors duration-200";
  return isActive ?
      `${baseClass} bg-secondary text-foreground`
    : `${baseClass} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`;
}

/**
 * 设置中心模态框主组件
 */
export const SettingsCenterModal: React.FC<SettingsCenterModalProps> = ({
  isOpen,
  onClose,
  autoAppendComboSpace,
  onToggleAutoAppendComboSpace,
  launchAtStartupEnabled,
  isLaunchAtStartupAvailable,
  onToggleLaunchAtStartup,
  windowBehavior,
  onWindowBehaviorChange,
  pasteHotkeyMode,
  onPasteHotkeyModeChange,
  contentItemTooltipEnabled,
  onToggleContentItemTooltip,
  soundEnabled,
  onToggleSoundEnabled,
  theme,
  onThemeChange,
  onOpenImportExportWizard,
  onOpenUserGuide,
  onOpenLicenseManager,
  isPro,
  aiEngineConfig,
  onAiEngineConfigChange,
  onValidateAiProvider,
}) => {
  const { t, locale, setLocale } = useI18n();

  const isMac = useMemo(() => navigator.platform.toUpperCase().indexOf("MAC") >= 0, []);

  /**
   * 窗口行为选项
   */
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

  /**
   * 主题选项
   */
  const themeOptions = useMemo(
    (): Array<{ value: ThemeMode; label: string }> => [
      { value: "system", label: t("theme.system") },
      { value: "dark", label: t("theme.dark") },
      { value: "light", label: t("theme.light") },
    ],
    [t],
  );

  /**
   * 草稿配置状态
   */
  const [draftConfig, setDraftConfig] = useState<AiEngineConfig>(aiEngineConfig);

  /**
   * 当前正在编辑的Provider ID
   */
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);

  /**
   * 验证加载状态
   */
  const [validationLoadingId, setValidationLoadingId] = useState<string | null>(null);

  /**
   * 验证消息映射
   */
  const [validationMessages, setValidationMessages] = useState<Record<string, string>>({});

  /**
   * 当模态框打开时初始化草稿配置
   */
  useEffect(() => {
    if (!isOpen) return;

    setDraftConfig({
      ...aiEngineConfig,
      custom_functions: normalizeCustomFunctionsAuthoringState(aiEngineConfig.custom_functions),
    });
    setValidationMessages({});
    setValidationLoadingId(null);
  }, [isOpen, aiEngineConfig]);

  /**
   * 延迟保存配置变更
   */
  useEffect(() => {
    if (!isOpen) return;

    const timer = setTimeout(() => {
      onAiEngineConfigChange(draftConfig);
    }, 250);

    return () => clearTimeout(timer);
  }, [draftConfig, isOpen, onAiEngineConfigChange]);

  /**
   * Dismiss close (Escape / X / overlay) — persist draft but play no success sound.
   * The cancel sound is handled by ModalTemplate's handleOpenChange.
   */
  const handleDismiss = useCallback(() => {
    onAiEngineConfigChange(draftConfig);
    onClose();
    emitSettingsSyncEvent();
  }, [onAiEngineConfigChange, draftConfig, onClose]);

  /**
   * Intentional close (Close button) — persist draft and play success sound.
   */
  const handleSaveAndClose = useCallback(() => {
    onAiEngineConfigChange(draftConfig);
    playSound("/sounds/success-3.mp3");
    onClose();
    emitSettingsSyncEvent();
  }, [onAiEngineConfigChange, draftConfig, onClose]);

  /**
   * 处理打开导入/导出向导
   */
  const handleOpenJsonWizard = () => {
    onOpenImportExportWizard();
  };

  /**
   * 处理打开用户指南
   */
  const handleOpenUserGuideFromSettings = () => {
    onOpenUserGuide();
  };

  /**
   * 处理打开许可管理器
   */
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
    >
      <div className="grid grid-cols-1 gap-4">
        {/* 行为设置 */}
        <ModalSection className={STYLES.section}>
          <h3 className="font-semibold text-foreground">{t("settings.behavior")}</h3>
          <SettingsSwitchRow
            title={t("settings.launchAtStartup")}
            description={
              isLaunchAtStartupAvailable ? t("settings.launchAtStartupDesc") : t("settings.launchAtStartupNotAvailable")
            }
            checked={launchAtStartupEnabled}
            onToggle={onToggleLaunchAtStartup}
            disabled={!isLaunchAtStartupAvailable}
          />
          <SettingsSwitchRow
            title={t("settings.autoSpace")}
            description={t("settings.autoSpaceDesc")}
            checked={autoAppendComboSpace}
            onToggle={onToggleAutoAppendComboSpace}
          />
          <SegmentedControl
            label={t("settings.windowMode")}
            description={t("settings.windowModeDesc")}
            options={windowBehaviorOptions}
            value={windowBehavior}
            onChange={onWindowBehaviorChange}
          />
          <SegmentedControl
            label={t("settings.pasteShortcut")}
            description={t("settings.pasteShortcutDesc")}
            options={PASTE_HOTKEY_OPTIONS}
            value={pasteHotkeyMode}
            onChange={onPasteHotkeyModeChange}
          />
          <SettingsSwitchRow
            title={t("settings.soundEffects")}
            description={t("settings.soundEffectsDesc")}
            checked={soundEnabled}
            onToggle={onToggleSoundEnabled}
          />
        </ModalSection>

        {/* 外观设置 */}
        <ModalSection className={STYLES.section}>
          <h3 className="font-semibold text-foreground">{t("settings.appearance")}</h3>
          <SegmentedControl
            label={t("settings.theme")}
            description={t("settings.themeDesc")}
            options={themeOptions}
            value={theme}
            onChange={onThemeChange}
          />
          <SettingsSwitchRow
            title={t("settings.tooltips")}
            description={t("settings.tooltipsDesc")}
            checked={contentItemTooltipEnabled}
            onToggle={onToggleContentItemTooltip}
          />
          <div className={STYLES.panel}>
            <p className="text-sm text-foreground">{t("settings.language")}</p>
            <p className="mt-1 text-xs text-foreground-variant">{t("settings.languageDesc")}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                className={getSegmentButtonClass(locale === "zh-CN")}
                onClick={() => setLocale("zh-CN")}
              >
                中文
              </button>
              <button type="button" className={getSegmentButtonClass(locale === "en")} onClick={() => setLocale("en")}>
                English
              </button>
            </div>
          </div>
        </ModalSection>

        {/* 数据管理 */}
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

        {/* AI引擎配置 */}
        <ModalSection className={STYLES.section}>
          <ProviderConfigSection
            config={draftConfig}
            onConfigChange={setDraftConfig}
            onValidateProvider={onValidateAiProvider}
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

        {/* 帮助与许可 */}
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
