import React, { useEffect, useMemo, useState } from "react";
import type {
  ThemeMode,
  WindowBehavior,
  PasteHotkeyMode,
  AiEngineConfig,
  AiFunctionType,
  AiProviderConfig,
  AiProviderType,
  AiValidateProviderResult,
  AiWritingTone,
  AiPromptOutputFormat,
  AiTikTokScriptDuration,
  AiTikTokScriptTone,
  AiXPostMaxLength,
  AiXPostTone,
  CustomAiFunctionConfig,
} from "../../types";
import { getDefaultAiSystemPrompt, getEffectiveAiSystemPrompt } from "../../types";
import { emitSettingsSyncEvent } from "../../constants/settingsEvents";
import { UserGuide, KeyIcon, CrownIcon, Folder } from "../icons";
import Select from "../ui/Select";
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from "./common/ModalTemplate";
import { useI18n } from "../../i18n";

const PASTE_HOTKEY_OPTIONS: Array<{ value: PasteHotkeyMode; label: string }> = [
  { value: "ctrl-v", label: "Ctrl+V" },
  { value: "ctrl-shift-v", label: "Ctrl+Shift+V" },
];

const PROVIDER_TYPE_OPTIONS: Array<{ value: AiProviderType; label: string }> = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "ollama", label: "Ollama" },
  { value: "custom", label: "Custom" },
];

const WRITING_TONE_OPTIONS: Array<{ value: AiWritingTone; label: string }> = [
  { value: "formal", label: "Formal" },
  { value: "friendly", label: "Friendly" },
  { value: "concise", label: "Concise" },
  { value: "expanded", label: "Expanded" },
];

const PROMPT_OUTPUT_OPTIONS: Array<{
  value: AiPromptOutputFormat;
  label: string;
}> = [
  { value: "structured", label: "Structured" },
  { value: "natural", label: "Natural" },
];

const TIKTOK_SCRIPT_DURATION_OPTIONS: Array<{
  value: AiTikTokScriptDuration;
  label: string;
}> = [
  { value: "15s", label: "15s" },
  { value: "30s", label: "30s" },
  { value: "60s", label: "60s" },
];

const TIKTOK_SCRIPT_TONE_OPTIONS: Array<{
  value: AiTikTokScriptTone;
  label: string;
}> = [
  { value: "engaging", label: "Engaging" },
  { value: "educational", label: "Educational" },
  { value: "persuasive", label: "Persuasive" },
];

const X_POST_TONE_OPTIONS: Array<{
  value: AiXPostTone;
  label: string;
}> = [
  { value: "engaging", label: "Engaging" },
  { value: "professional", label: "Professional" },
  { value: "casual", label: "Casual" },
];

const X_POST_MAX_LENGTH_OPTIONS: Array<{
  value: AiXPostMaxLength;
  label: string;
}> = [
  { value: "140", label: "140" },
  { value: "220", label: "220" },
  { value: "280", label: "280" },
];

const SECTION_CLASS = "rounded-2xl border border-border/20 p-4";
const PANEL_CLASS = "rounded-lg bg-surface p-4";
const SEGMENT_GRID_CLASS = "mt-2 grid grid-cols-3 gap-2";
const ACTION_BUTTON_CLASS = "text-xs";
const AI_INPUT_CLASS =
  "w-full rounded-sm bg-surface-variant px-3 py-2 text-sm text-foreground placeholder:text-foreground-variant perfect-flat";
const AI_CARD_CLASS = "rounded-lg border border-border/20 p-4";
const AI_SUBTITLE_CLASS = "text-xs text-foreground-variant";
const AI_INLINE_BUTTON_CLASS =
  "inline-flex items-center justify-center rounded-sm bg-surface-variant px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat";
const AI_DANGER_BUTTON_CLASS =
  "inline-flex items-center justify-center rounded-sm bg-destructive/20 px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-destructive/40 disabled:cursor-not-allowed disabled:opacity-50 perfect-flat";
const AI_SELECT_CLASS = "!rounded-sm bg-surface-variant px-3 py-2";
const AI_TEXTAREA_CLASS = `${AI_INPUT_CLASS} min-h-32 resize-y`;
const CUSTOM_TEMPLATE_VARIABLE_PATTERN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

function getAiSystemPromptSection(
  t: (key: string, params?: Record<string, string | number>) => string
): Array<{ functionType: AiFunctionType; title: string; description: string }> {
  return [
    {
      functionType: "translation",
      title: t("settingsPrompts.translation"),
      description: t("settingsPrompts.translationDesc"),
    },
    {
      functionType: "writing_improve",
      title: t("settingsPrompts.improveWriting"),
      description: t("settingsPrompts.improveWritingDesc"),
    },
    {
      functionType: "prompt_optimize",
      title: t("settingsPrompts.optimizePrompt"),
      description: t("settingsPrompts.optimizePromptDesc"),
    },
    {
      functionType: "tiktok_script",
      title: t("settingsPrompts.tikTokScript"),
      description: t("settingsPrompts.tikTokScriptDesc"),
    },
    {
      functionType: "x_post",
      title: t("settingsPrompts.xPost"),
      description: t("settingsPrompts.xPostDesc"),
    },
  ];
}

const BUILTIN_AI_FUNCTION_TYPES: AiFunctionType[] = [
  "translation",
  "writing_improve",
  "prompt_optimize",
  "tiktok_script",
  "x_post",
];

const DEFAULT_CUSTOM_FUNCTION_NAME_PREFIX = "Rewrite Assistant";
const DEFAULT_CUSTOM_FUNCTION_DESCRIPTION =
  "Rewrite the current content with clearer wording while preserving meaning.";
const DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT =
  "You are a rewriting assistant. Improve clarity, flow, and readability while preserving intent, facts, and important constraints.";
const DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE =
  "Rewrite the following text while keeping its original meaning:\n\n{{input}}";

function getSegmentButtonClass(isActive: boolean): string {
  const baseClass = "rounded-sm p-2 text-xs uppercase transition-colors duration-200";
  return isActive
    ? `${baseClass} bg-secondary text-foreground`
    : `${baseClass} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`;
}

function renderSegmentedControl<T extends string>(params: {
  label: string;
  description?: string;
  labelClassName?: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}): React.JSX.Element {
  const {
    label,
    description,
    labelClassName = "text-sm text-foreground",
    options,
    value,
    onChange,
  } = params;
  const gridClassName = options.length === 2 ? "mt-2 grid grid-cols-2 gap-2" : SEGMENT_GRID_CLASS;

  return (
    <div className={PANEL_CLASS}>
      <p className={labelClassName}>{label}</p>
      {description ? <p className="mt-1 text-xs text-foreground-variant">{description}</p> : null}
      <div className={gridClassName}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={getSegmentButtonClass(value === option.value)}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface SettingsSwitchRowProps {
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
}

const SettingsSwitchRow: React.FC<SettingsSwitchRowProps> = ({
  title,
  description,
  checked,
  onToggle,
  disabled = false,
}) => {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-surface p-4">
      <div className="min-w-0 space-y-1">
        <p className="text-sm text-foreground">{title}</p>
        <p className="text-xs text-foreground-variant">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={onToggle}
        className={
          "relative h-6 w-11 rounded-full transition-colors duration-200 perfect-flat " +
          (checked ? "bg-secondary" : "bg-surface-variant") +
          (disabled ? " opacity-50 cursor-not-allowed" : " cursor-pointer")
        }
      >
        <span
          className={
            "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background transition-transform duration-200 " +
            (checked ? "translate-x-5" : "translate-x-0")
          }
        />
      </button>
    </div>
  );
};

function createProviderDraft(): AiProviderConfig {
  const now = Date.now();
  return {
    id: `provider-${now}`,
    name: `Provider ${new Date(now).toLocaleTimeString()}`,
    provider_type: "openai",
    api_base_url: "https://api.openai.com/v1",
    api_key: "",
    model: "gpt-5.4",
    max_tokens: 12800,
    temperature: 0.7,
    timeout_ms: 30000,
  };
}

function createCustomFunctionDraft(providerInstanceId: string | null): CustomAiFunctionConfig {
  const now = Date.now();
  return {
    id: `custom-fn-${now}`,
    name: `${DEFAULT_CUSTOM_FUNCTION_NAME_PREFIX} ${new Date(now).toLocaleTimeString()}`,
    description: DEFAULT_CUSTOM_FUNCTION_DESCRIPTION,
    enabled: true,
    provider_instance_id: providerInstanceId,
    system_prompt_template: DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT,
    user_prompt_template: DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE,
    variable_defaults: {},
  };
}

function parseLanguageList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function bindUnboundBuiltinsToProvider(
  bindings: AiEngineConfig["bindings"],
  providerId: string
): AiEngineConfig["bindings"] {
  return BUILTIN_AI_FUNCTION_TYPES.reduce<AiEngineConfig["bindings"]>(
    (nextBindings, functionType) => {
      if (nextBindings[functionType].instance_id) {
        return nextBindings;
      }

      return {
        ...nextBindings,
        [functionType]: { instance_id: providerId },
      };
    },
    bindings
  );
}

function unbindProviderFromBuiltins(
  bindings: AiEngineConfig["bindings"],
  providerId: string
): AiEngineConfig["bindings"] {
  return BUILTIN_AI_FUNCTION_TYPES.reduce<AiEngineConfig["bindings"]>(
    (nextBindings, functionType) => ({
      ...nextBindings,
      [functionType]: {
        instance_id:
          nextBindings[functionType].instance_id === providerId
            ? null
            : nextBindings[functionType].instance_id,
      },
    }),
    bindings
  );
}

function getValidationMessageClass(message: string): string {
  if (message.toLowerCase().includes("successful")) {
    return "text-emerald-500";
  }
  return "text-destructive";
}

function hasCustomSystemPrompt(value: string | null): boolean {
  return Boolean(value?.trim());
}

function extractTemplateVariables(template: string): string[] {
  const seen = new Set<string>();
  const variables: string[] = [];
  const pattern = new RegExp(CUSTOM_TEMPLATE_VARIABLE_PATTERN.source, "g");
  let match = pattern.exec(template);

  while (match) {
    const variable = match[1];
    if (!seen.has(variable)) {
      seen.add(variable);
      variables.push(variable);
    }
    match = pattern.exec(template);
  }

  return variables;
}

function normalizeVariableDefaults(
  defaults: CustomAiFunctionConfig["variable_defaults"]
): Record<string, string> {
  if (!defaults || typeof defaults !== "object") {
    return {};
  }

  return Object.entries(defaults).reduce<Record<string, string>>((accumulator, [key, value]) => {
    if (!key.trim()) {
      return accumulator;
    }
    accumulator[key] = typeof value === "string" ? value : String(value ?? "");
    return accumulator;
  }, {});
}

function getCustomFunctionRuntimeVariables(
  customFunction: Pick<CustomAiFunctionConfig, "system_prompt_template" | "user_prompt_template">
): string[] {
  const systemTemplateVariables = extractTemplateVariables(customFunction.system_prompt_template);
  const userTemplateVariables = extractTemplateVariables(customFunction.user_prompt_template);

  return Array.from(new Set([...systemTemplateVariables, ...userTemplateVariables])).filter(
    (variable) => variable !== "input"
  );
}

function customFunctionHasInputPlaceholder(
  customFunction: Pick<CustomAiFunctionConfig, "user_prompt_template">
): boolean {
  return extractTemplateVariables(customFunction.user_prompt_template).includes("input");
}

function normalizeCustomFunctionAuthoringState(
  customFunction: CustomAiFunctionConfig
): CustomAiFunctionConfig {
  if (customFunctionHasInputPlaceholder(customFunction)) {
    return customFunction;
  }

  return {
    ...customFunction,
    enabled: false,
  };
}

function normalizeCustomFunctionsAuthoringState(
  customFunctions: CustomAiFunctionConfig[] | undefined
): CustomAiFunctionConfig[] {
  return (customFunctions ?? []).map(normalizeCustomFunctionAuthoringState);
}

function pruneVariableDefaultsToTemplate(
  defaults: CustomAiFunctionConfig["variable_defaults"],
  allowedVariables: string[]
): Record<string, string> {
  const normalizedDefaults = normalizeVariableDefaults(defaults);
  const allowed = new Set(allowedVariables);

  return Object.fromEntries(Object.entries(normalizedDefaults).filter(([key]) => allowed.has(key)));
}

function updateProviderById(
  providers: AiProviderConfig[],
  providerId: string,
  updater: (provider: AiProviderConfig) => AiProviderConfig
): AiProviderConfig[] {
  return providers.map((provider) => (provider.id === providerId ? updater(provider) : provider));
}

function clearCustomFunctionProviderReferences(
  customFunctions: CustomAiFunctionConfig[] | undefined,
  providerId: string
): CustomAiFunctionConfig[] {
  return (customFunctions ?? []).map((customFunction) =>
    customFunction.provider_instance_id === providerId
      ? { ...customFunction, provider_instance_id: null }
      : customFunction
  );
}

function updateCustomFunctionById(
  customFunctions: CustomAiFunctionConfig[] | undefined,
  functionId: string,
  updater: (customFunction: CustomAiFunctionConfig) => CustomAiFunctionConfig
): CustomAiFunctionConfig[] {
  return (customFunctions ?? []).map((customFunction) =>
    customFunction.id === functionId ? updater(customFunction) : customFunction
  );
}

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
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  onOpenImportExportWizard: () => void;
  onOpenUserGuide: () => void;
  onOpenLicenseManager: () => void;
  isPremium: boolean;
  aiEngineConfig: AiEngineConfig;
  onAiEngineConfigChange: (config: AiEngineConfig) => void;
  onValidateAiProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;
}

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
  theme,
  onThemeChange,
  onOpenImportExportWizard,
  onOpenUserGuide,
  onOpenLicenseManager,
  isPremium,
  aiEngineConfig,
  onAiEngineConfigChange,
  onValidateAiProvider,
}) => {
  const { t, locale, setLocale } = useI18n();

  const windowBehaviorOptions = useMemo(
    (): Array<{ value: WindowBehavior; label: string }> => [
      { value: "normal", label: t("windowBehavior.normal") },
      { value: "minimize", label: t("windowBehavior.minimizeToTray") },
      { value: "always-on-top", label: t("windowBehavior.alwaysOnTop") },
    ],
    [t]
  );

  const themeOptions = useMemo(
    (): Array<{ value: ThemeMode; label: string }> => [
      { value: "system", label: t("theme.system") },
      { value: "dark", label: t("theme.dark") },
      { value: "light", label: t("theme.light") },
    ],
    [t]
  );

  const [draftConfig, setDraftConfig] = useState<AiEngineConfig>(aiEngineConfig);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [validationLoadingId, setValidationLoadingId] = useState<string | null>(null);
  const [validationMessages, setValidationMessages] = useState<Record<string, string>>({});
  // Local state for translation priority input to allow free typing
  const [translationPriorityInput, setTranslationPriorityInput] = useState(
    draftConfig.function_params.translation.target_languages_priority.join(", ")
  );

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    setDraftConfig({
      ...aiEngineConfig,
      custom_functions: normalizeCustomFunctionsAuthoringState(aiEngineConfig.custom_functions),
    });
    setValidationMessages({});
    setValidationLoadingId(null);
    setTranslationPriorityInput(
      aiEngineConfig.function_params.translation.target_languages_priority.join(", ")
    );
  }, [isOpen, aiEngineConfig]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const timer = setTimeout(() => {
      onAiEngineConfigChange(draftConfig);
    }, 250);

    return () => clearTimeout(timer);
  }, [draftConfig, isOpen, onAiEngineConfigChange]);

  const providerOptions = useMemo(() => {
    return [
      {
        value: "__none__",
        label: t("settings.notConfigured"),
      },
      ...draftConfig.providers.map((provider) => ({
        value: provider.id,
        label: `${provider.name} (${provider.model})`,
      })),
    ];
  }, [draftConfig.providers, t]);

  const editingProvider = useMemo(() => {
    if (!editingProviderId) {
      return null;
    }
    return draftConfig.providers.find((provider) => provider.id === editingProviderId) ?? null;
  }, [draftConfig.providers, editingProviderId]);

  const updateDraft = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    setDraftConfig((prev) => updater(prev));
  };

  const handleModalClose = () => {
    onAiEngineConfigChange(draftConfig);
    onClose();
    emitSettingsSyncEvent();
  };

  const handleOpenJsonWizard = () => {
    onOpenImportExportWizard();
  };

  const handleOpenUserGuideFromSettings = () => {
    onOpenUserGuide();
  };

  const handleOpenLicenseManagerFromSettings = () => {
    onOpenLicenseManager();
  };

  const handleAddProvider = () => {
    const provider = createProviderDraft();
    updateDraft((prev) => ({
      ...prev,
      providers: [...prev.providers, provider],
      bindings:
        prev.providers.length === 0
          ? bindUnboundBuiltinsToProvider(prev.bindings, provider.id)
          : prev.bindings,
    }));
    setEditingProviderId(provider.id);
  };

  const handleDeleteProvider = (providerId: string) => {
    updateDraft((prev) => ({
      ...prev,
      providers: prev.providers.filter((provider) => provider.id !== providerId),
      bindings: unbindProviderFromBuiltins(prev.bindings, providerId),
      custom_functions: clearCustomFunctionProviderReferences(prev.custom_functions, providerId),
    }));

    if (editingProviderId === providerId) {
      setEditingProviderId(null);
    }
  };

  const handleProviderFieldChange = <K extends keyof AiProviderConfig>(
    providerId: string,
    key: K,
    value: AiProviderConfig[K]
  ) => {
    updateDraft((prev) => ({
      ...prev,
      providers: updateProviderById(prev.providers, providerId, (provider) => ({
        ...provider,
        [key]: value,
      })),
    }));
  };

  function normalizeUpdatedCustomFunction(
    customFunction: CustomAiFunctionConfig
  ): CustomAiFunctionConfig {
    return normalizeCustomFunctionAuthoringState({
      ...customFunction,
      variable_defaults: pruneVariableDefaultsToTemplate(
        customFunction.variable_defaults,
        getCustomFunctionRuntimeVariables(customFunction)
      ),
    });
  }

  const handleProviderValidation = async (provider: AiProviderConfig) => {
    setValidationLoadingId(provider.id);
    try {
      const result = await onValidateAiProvider(provider);
      setValidationMessages((prev) => ({
        ...prev,
        [provider.id]: result.ok
          ? `Connection successful${result.latency_ms ? ` (${result.latency_ms}ms)` : ""}`
          : result.error || "Validation failed",
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setValidationMessages((prev) => ({
        ...prev,
        [provider.id]: message,
      }));
    } finally {
      setValidationLoadingId(null);
    }
  };

  const isAiConfigReady = draftConfig.providers.length > 0;
  const customFunctions = draftConfig.custom_functions ?? [];

  const handleAddCustomFunction = () => {
    const providerInstanceId =
      draftConfig.providers.length === 1 ? draftConfig.providers[0].id : null;
    updateDraft((prev) => ({
      ...prev,
      custom_functions: [
        ...(prev.custom_functions ?? []),
        createCustomFunctionDraft(providerInstanceId),
      ],
    }));
  };

  const handleDeleteCustomFunction = (functionId: string) => {
    updateDraft((prev) => ({
      ...prev,
      custom_functions: (prev.custom_functions ?? []).filter(
        (customFunction) => customFunction.id !== functionId
      ),
    }));
  };

  const handleCustomFunctionFieldChange = <K extends keyof CustomAiFunctionConfig>(
    functionId: string,
    key: K,
    value: CustomAiFunctionConfig[K]
  ) => {
    updateDraft((prev) => ({
      ...prev,
      custom_functions: updateCustomFunctionById(
        prev.custom_functions,
        functionId,
        (customFunction) => {
          const nextCustomFunction = {
            ...customFunction,
            [key]: value,
          };

          if (key === "system_prompt_template" || key === "user_prompt_template") {
            return normalizeUpdatedCustomFunction(nextCustomFunction);
          }

          return normalizeCustomFunctionAuthoringState(nextCustomFunction);
        }
      ),
    }));
  };

  const handleCustomFunctionVariableDefaultChange = (
    functionId: string,
    variableName: string,
    value: string
  ) => {
    updateDraft((prev) => ({
      ...prev,
      custom_functions: updateCustomFunctionById(
        prev.custom_functions,
        functionId,
        (customFunction) => {
          const currentDefaults = normalizeVariableDefaults(customFunction.variable_defaults);
          if (value.trim()) {
            currentDefaults[variableName] = value;
          } else {
            delete currentDefaults[variableName];
          }

          return {
            ...customFunction,
            variable_defaults: currentDefaults,
          };
        }
      ),
    }));
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={handleModalClose}
      title={t("settings.title")}
      description={t("settings.title") + " — " + t("settings.general")}
      maxWidth="lg"
      className="max-h-[90vh]"
    >
      <div className="grid grid-cols-1 gap-4">
        <ModalSection className={SECTION_CLASS}>
          <h3 className="font-semibold text-foreground">{t("settings.general")}</h3>
          <SettingsSwitchRow
            title={t("settings.launchAtStartup")}
            description={
              isLaunchAtStartupAvailable
                ? t("settings.launchAtStartupDesc")
                : t("settings.launchAtStartupNotAvailable")
            }
            checked={launchAtStartupEnabled}
            onToggle={onToggleLaunchAtStartup}
            disabled={!isLaunchAtStartupAvailable}
          />
        </ModalSection>

        <ModalSection className={SECTION_CLASS}>
          <h3 className="font-semibold text-foreground">{t("settings.behavior")}</h3>
          {renderSegmentedControl({
            label: t("settings.windowMode"),
            options: windowBehaviorOptions,
            value: windowBehavior,
            onChange: onWindowBehaviorChange,
          })}
          {renderSegmentedControl({
            label: t("settings.pasteShortcut"),
            description: t("settings.pasteShortcutDesc"),
            options: PASTE_HOTKEY_OPTIONS,
            value: pasteHotkeyMode,
            onChange: onPasteHotkeyModeChange,
          })}
          <SettingsSwitchRow
            title={t("settings.autoSpace")}
            description={t("settings.autoSpaceDesc")}
            checked={autoAppendComboSpace}
            onToggle={onToggleAutoAppendComboSpace}
          />
        </ModalSection>

        <ModalSection className={SECTION_CLASS}>
          <h3 className="font-semibold text-foreground">{t("settings.appearance")}</h3>
          {renderSegmentedControl({
            label: t("settings.theme"),
            options: themeOptions,
            value: theme,
            onChange: onThemeChange,
          })}
          <SettingsSwitchRow
            title={t("settings.tooltips")}
            description={t("settings.tooltipsDesc")}
            checked={contentItemTooltipEnabled}
            onToggle={onToggleContentItemTooltip}
          />
        </ModalSection>

        <ModalSection className={SECTION_CLASS}>
          <h3 className="font-semibold text-foreground">{t("settings.appearance")}</h3>
          <div className={PANEL_CLASS}>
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
              <button
                type="button"
                className={getSegmentButtonClass(locale === "en")}
                onClick={() => setLocale("en")}
              >
                English
              </button>
            </div>
          </div>
        </ModalSection>

        <ModalSection className={SECTION_CLASS}>
          <h3 className="text-sm font-semibold text-foreground">{t("settings.dataManagement")}</h3>
          <div className="grid grid-cols-1">
            <ModalButton
              type="button"
              variant="surface"
              fullWidth
              className={ACTION_BUTTON_CLASS}
              onClick={handleOpenJsonWizard}
            >
              <Folder className="h-4 w-4" />
              {t("settings.importExport")}
            </ModalButton>
          </div>
        </ModalSection>

        <ModalSection className={SECTION_CLASS}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-foreground">{t("settings.aiEngine")}</h3>
            <ModalButton
              type="button"
              variant="secondary"
              fullWidth={false}
              className="px-3 py-2 text-xs !rounded-sm"
              onClick={handleAddProvider}
            >
              {t("settings.addProvider")}
            </ModalButton>
          </div>

          <div className="space-y-2">
            {draftConfig.providers.length === 0 ? (
              <div className={`${AI_CARD_CLASS} text-xs text-foreground-variant`}>
                {t("settings.noProviders")}
              </div>
            ) : (
              draftConfig.providers.map((provider) => (
                <div key={provider.id} className={`${AI_CARD_CLASS} space-y-2`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="truncate text-sm text-foreground">{provider.name}</p>
                      <p className={AI_SUBTITLE_CLASS}>
                        {provider.provider_type} · {provider.model}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className={AI_INLINE_BUTTON_CLASS}
                        onClick={() => setEditingProviderId(provider.id)}
                      >
                        {t("settings.edit").toUpperCase()}
                      </button>
                      <button
                        type="button"
                        className={AI_INLINE_BUTTON_CLASS}
                        onClick={() => void handleProviderValidation(provider)}
                        disabled={validationLoadingId === provider.id}
                      >
                        {validationLoadingId === provider.id
                          ? `${t("settings.test").toUpperCase()}ING...`
                          : t("settings.test").toUpperCase()}
                      </button>
                      <button
                        type="button"
                        className={AI_DANGER_BUTTON_CLASS}
                        onClick={() => handleDeleteProvider(provider.id)}
                      >
                        {t("settings.delete").toUpperCase()}
                      </button>
                    </div>
                  </div>
                  {validationMessages[provider.id] && (
                    <p
                      className={`text-xs ${getValidationMessageClass(
                        validationMessages[provider.id]
                      )}`}
                    >
                      {validationMessages[provider.id]}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>

          {editingProvider && (
            <div className={`${AI_CARD_CLASS} space-y-2`}>
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-foreground">{t("settings.edit")}</p>
                <button
                  type="button"
                  className="text-sm text-foreground transition-colors duration-200 hover:text-secondary"
                  onClick={() => setEditingProviderId(null)}
                >
                  {t("common.close")}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2">
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.providerName")}</p>
                  <input
                    className={AI_INPUT_CLASS}
                    value={editingProvider.name}
                    onChange={(event) =>
                      handleProviderFieldChange(editingProvider.id, "name", event.target.value)
                    }
                    placeholder="Provider name"
                  />
                </div>
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.providerType")}</p>
                  <Select
                    value={editingProvider.provider_type}
                    onChange={(value) =>
                      handleProviderFieldChange(
                        editingProvider.id,
                        "provider_type",
                        value as AiProviderType
                      )
                    }
                    options={PROVIDER_TYPE_OPTIONS}
                    className={AI_SELECT_CLASS}
                    menuClassName="border border-border/20"
                  />
                </div>
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.endpoint")}</p>
                  <input
                    className={AI_INPUT_CLASS}
                    value={editingProvider.api_base_url}
                    onChange={(event) =>
                      handleProviderFieldChange(
                        editingProvider.id,
                        "api_base_url",
                        event.target.value
                      )
                    }
                    placeholder="https://api.openai.com/v1"
                  />
                </div>
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.apiKey")}</p>
                  <input
                    className={AI_INPUT_CLASS}
                    type="password"
                    value={editingProvider.api_key}
                    onChange={(event) =>
                      handleProviderFieldChange(editingProvider.id, "api_key", event.target.value)
                    }
                    placeholder="sk-..."
                  />
                </div>
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.model")}</p>
                  <input
                    className={AI_INPUT_CLASS}
                    value={editingProvider.model}
                    onChange={(event) =>
                      handleProviderFieldChange(editingProvider.id, "model", event.target.value)
                    }
                    placeholder="gpt-5.4"
                  />
                </div>
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.maxTokens")}</p>
                  <input
                    className={AI_INPUT_CLASS}
                    type="number"
                    value={editingProvider.max_tokens}
                    onChange={(event) =>
                      handleProviderFieldChange(
                        editingProvider.id,
                        "max_tokens",
                        Number(event.target.value || 0)
                      )
                    }
                    placeholder="12800"
                  />
                </div>
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.temperature")}</p>
                  <input
                    className={AI_INPUT_CLASS}
                    type="number"
                    step="0.1"
                    min="0"
                    max="2"
                    value={editingProvider.temperature}
                    onChange={(event) =>
                      handleProviderFieldChange(
                        editingProvider.id,
                        "temperature",
                        Number(event.target.value || 0)
                      )
                    }
                    placeholder="0.3"
                  />
                </div>
                <div className="space-y-1">
                  <p className={AI_SUBTITLE_CLASS}>{t("settings.timeout")}</p>
                  <input
                    className={AI_INPUT_CLASS}
                    type="number"
                    value={editingProvider.timeout_ms}
                    onChange={(event) =>
                      handleProviderFieldChange(
                        editingProvider.id,
                        "timeout_ms",
                        Number(event.target.value || 0)
                      )
                    }
                    placeholder="30000"
                  />
                </div>
              </div>
            </div>
          )}

          <div className={`${AI_CARD_CLASS} grid grid-cols-1 gap-4`}>
            <p className="text-sm font-semibold text-foreground">
              {t("settings.providerBindings")}
            </p>
            <div className="grid grid-cols-1 gap-2">
              <div className="space-y-2 rounded-md bg-surface p-4">
                <p className="text-xs text-foreground">{t("aiBuiltinFunc.translate")}</p>
                <Select
                  value={draftConfig.bindings.translation.instance_id}
                  onChange={(value) => {
                    const nextValue = String(value) === "__none__" ? null : String(value);
                    updateDraft((prev) => ({
                      ...prev,
                      bindings: {
                        ...prev.bindings,
                        translation: { instance_id: nextValue },
                      },
                    }));
                  }}
                  options={providerOptions}
                  placeholder={
                    isAiConfigReady
                      ? t("settings.selectProviderPlaceholder")
                      : t("settings.noProviderPlaceholder")
                  }
                  disabled={!isAiConfigReady}
                  className={AI_SELECT_CLASS}
                  menuClassName="border border-border/20"
                />
              </div>
              <div className="space-y-2 rounded-md bg-surface p-4">
                <p className="text-xs text-foreground">{t("aiBuiltinFunc.improveWriting")}</p>
                <Select
                  value={draftConfig.bindings.writing_improve.instance_id}
                  onChange={(value) => {
                    const nextValue = String(value) === "__none__" ? null : String(value);
                    updateDraft((prev) => ({
                      ...prev,
                      bindings: {
                        ...prev.bindings,
                        writing_improve: { instance_id: nextValue },
                      },
                    }));
                  }}
                  options={providerOptions}
                  placeholder={
                    isAiConfigReady
                      ? t("settings.selectProviderPlaceholder")
                      : t("settings.noProviderPlaceholder")
                  }
                  disabled={!isAiConfigReady}
                  className={AI_SELECT_CLASS}
                  menuClassName="border border-border/20"
                />
              </div>
              <div className="space-y-2 rounded-md bg-surface p-4">
                <p className="text-xs text-foreground">{t("aiBuiltinFunc.optimizePrompt")}</p>
                <Select
                  value={draftConfig.bindings.prompt_optimize.instance_id}
                  onChange={(value) => {
                    const nextValue = String(value) === "__none__" ? null : String(value);
                    updateDraft((prev) => ({
                      ...prev,
                      bindings: {
                        ...prev.bindings,
                        prompt_optimize: { instance_id: nextValue },
                      },
                    }));
                  }}
                  options={providerOptions}
                  placeholder={
                    isAiConfigReady
                      ? t("settings.selectProviderPlaceholder")
                      : t("settings.noProviderPlaceholder")
                  }
                  disabled={!isAiConfigReady}
                  className={AI_SELECT_CLASS}
                  menuClassName="border border-border/20"
                />
              </div>
              <div className="space-y-2 rounded-md bg-surface p-4">
                <p className="text-xs text-foreground">{t("aiBuiltinFunc.tikTokScript")}</p>
                <Select
                  value={draftConfig.bindings.tiktok_script.instance_id}
                  onChange={(value) => {
                    const nextValue = String(value) === "__none__" ? null : String(value);
                    updateDraft((prev) => ({
                      ...prev,
                      bindings: {
                        ...prev.bindings,
                        tiktok_script: { instance_id: nextValue },
                      },
                    }));
                  }}
                  options={providerOptions}
                  placeholder={
                    isAiConfigReady
                      ? t("settings.selectProviderPlaceholder")
                      : t("settings.noProviderPlaceholder")
                  }
                  disabled={!isAiConfigReady}
                  className={AI_SELECT_CLASS}
                  menuClassName="border border-border/20"
                />
              </div>
              <div className="space-y-2 rounded-md bg-surface p-4">
                <p className="text-xs text-foreground">{t("aiBuiltinFunc.xPost")}</p>
                <Select
                  value={draftConfig.bindings.x_post.instance_id}
                  onChange={(value) => {
                    const nextValue = String(value) === "__none__" ? null : String(value);
                    updateDraft((prev) => ({
                      ...prev,
                      bindings: {
                        ...prev.bindings,
                        x_post: { instance_id: nextValue },
                      },
                    }));
                  }}
                  options={providerOptions}
                  placeholder={
                    isAiConfigReady
                      ? t("settings.selectProviderPlaceholder")
                      : t("settings.noProviderPlaceholder")
                  }
                  disabled={!isAiConfigReady}
                  className={AI_SELECT_CLASS}
                  menuClassName="border border-border/20"
                />
              </div>
            </div>
          </div>

          <div className={`${AI_CARD_CLASS} grid grid-cols-1 gap-4`}>
            <p className="text-sm font-semibold text-foreground">{t("settings.parameters")}</p>
            <div className="space-y-2 rounded-md bg-surface p-4">
              <p className="text-xs text-foreground">{t("settings.translationLanguages")}</p>
              <input
                className={AI_INPUT_CLASS}
                value={translationPriorityInput}
                onChange={(event) => {
                  setTranslationPriorityInput(event.target.value);
                }}
                onBlur={() => {
                  updateDraft((prev) => ({
                    ...prev,
                    function_params: {
                      ...prev.function_params,
                      translation: {
                        ...prev.function_params.translation,
                        target_languages_priority: parseLanguageList(translationPriorityInput),
                      },
                    },
                  }));
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                  }
                }}
                placeholder="en, zh-CN, ja"
              />
              <p className="text-xs text-foreground-variant">
                {t("settings.translationLanguagesDesc")}
              </p>
            </div>

            {renderSegmentedControl({
              label: t("settings.toneOutput"),
              labelClassName: "text-xs text-foreground",
              options: WRITING_TONE_OPTIONS,
              value: draftConfig.function_params.writing_improve.tone,
              onChange: (value) => {
                updateDraft((prev) => ({
                  ...prev,
                  function_params: {
                    ...prev.function_params,
                    writing_improve: {
                      ...prev.function_params.writing_improve,
                      tone: value,
                    },
                  },
                }));
              },
            })}

            {renderSegmentedControl({
              label: t("settings.optimizePromptOutputFormat"),
              labelClassName: "text-xs text-foreground",
              options: PROMPT_OUTPUT_OPTIONS,
              value: draftConfig.function_params.prompt_optimize.output_format,
              onChange: (value) => {
                updateDraft((prev) => ({
                  ...prev,
                  function_params: {
                    ...prev.function_params,
                    prompt_optimize: {
                      ...prev.function_params.prompt_optimize,
                      output_format: value,
                    },
                  },
                }));
              },
            })}

            {renderSegmentedControl({
              label: t("settings.duration"),
              labelClassName: "text-xs text-foreground",
              options: TIKTOK_SCRIPT_DURATION_OPTIONS,
              value: draftConfig.function_params.tiktok_script.duration,
              onChange: (value) => {
                updateDraft((prev) => ({
                  ...prev,
                  function_params: {
                    ...prev.function_params,
                    tiktok_script: {
                      ...prev.function_params.tiktok_script,
                      duration: value,
                    },
                  },
                }));
              },
            })}

            {renderSegmentedControl({
              label: t("settings.tikTokScriptTone"),
              labelClassName: "text-xs text-foreground",
              options: TIKTOK_SCRIPT_TONE_OPTIONS,
              value: draftConfig.function_params.tiktok_script.tone,
              onChange: (value) => {
                updateDraft((prev) => ({
                  ...prev,
                  function_params: {
                    ...prev.function_params,
                    tiktok_script: {
                      ...prev.function_params.tiktok_script,
                      tone: value,
                    },
                  },
                }));
              },
            })}

            {renderSegmentedControl({
              label: t("settings.xPostTone"),
              labelClassName: "text-xs text-foreground",
              options: X_POST_TONE_OPTIONS,
              value: draftConfig.function_params.x_post.tone,
              onChange: (value) => {
                updateDraft((prev) => ({
                  ...prev,
                  function_params: {
                    ...prev.function_params,
                    x_post: {
                      ...prev.function_params.x_post,
                      tone: value,
                    },
                  },
                }));
              },
            })}

            {renderSegmentedControl({
              label: t("settings.xPostMaxLength"),
              labelClassName: "text-xs text-foreground",
              options: X_POST_MAX_LENGTH_OPTIONS,
              value: draftConfig.function_params.x_post.max_length,
              onChange: (value) => {
                updateDraft((prev) => ({
                  ...prev,
                  function_params: {
                    ...prev.function_params,
                    x_post: {
                      ...prev.function_params.x_post,
                      max_length: value,
                    },
                  },
                }));
              },
            })}
          </div>

          <div className={`${AI_CARD_CLASS} grid grid-cols-1 gap-4`}>
            <p className="text-sm font-semibold text-foreground">{t("settings.systemPrompts")}</p>
            {getAiSystemPromptSection(t).map(({ functionType, title, description }) => {
              const functionParams = draftConfig.function_params[functionType];
              const overrideValue = functionParams.system_prompt_override;
              const isCustom = hasCustomSystemPrompt(overrideValue);
              const effectivePrompt = getEffectiveAiSystemPrompt(
                functionType,
                draftConfig.function_params
              );
              const defaultPrompt = getDefaultAiSystemPrompt(
                functionType,
                draftConfig.function_params
              );

              return (
                <div key={functionType} className="space-y-2 rounded-md bg-surface p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <p className="text-xs text-foreground">{title}</p>
                      <p className={AI_SUBTITLE_CLASS}>{description}</p>
                    </div>
                    <button
                      type="button"
                      className={AI_INLINE_BUTTON_CLASS}
                      onClick={() => {
                        updateDraft((prev) => ({
                          ...prev,
                          function_params: {
                            ...prev.function_params,
                            [functionType]: {
                              ...prev.function_params[functionType],
                              system_prompt_override: null,
                            },
                          },
                        }));
                      }}
                      disabled={!isCustom}
                    >
                      {t("settings.restoreDefault")}
                    </button>
                  </div>
                  <textarea
                    aria-label={`${title} system prompt`}
                    className={`${AI_TEXTAREA_CLASS} scrollbar-hide`}
                    value={effectivePrompt}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      const normalizedOverride = nextValue.trim().length === 0 ? null : nextValue;
                      updateDraft((prev) => ({
                        ...prev,
                        function_params: {
                          ...prev.function_params,
                          [functionType]: {
                            ...prev.function_params[functionType],
                            system_prompt_override: normalizedOverride,
                          },
                        },
                      }));
                    }}
                    placeholder={defaultPrompt}
                  />
                </div>
              );
            })}
          </div>

          <div className={`${AI_CARD_CLASS} grid grid-cols-1 gap-4`}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-foreground">
                {t("settings.customFunctions")}
              </p>
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="px-3 py-2 text-xs !rounded-sm"
                onClick={handleAddCustomFunction}
              >
                {t("settings.addCustomFunction")}
              </ModalButton>
            </div>

            {customFunctions.length === 0 ? (
              <div className="rounded-md bg-surface p-4 text-xs text-foreground-variant">
                {t("settings.noProviders")}
              </div>
            ) : (
              customFunctions.map((customFunction) => {
                const systemTemplateVariables = extractTemplateVariables(
                  customFunction.system_prompt_template
                );
                const userTemplateVariables = extractTemplateVariables(
                  customFunction.user_prompt_template
                );
                const allTemplateVariables = Array.from(
                  new Set([...systemTemplateVariables, ...userTemplateVariables])
                );
                const defaults = normalizeVariableDefaults(customFunction.variable_defaults);
                const runtimeVariableNames = allTemplateVariables.filter(
                  (variable) => variable !== "input"
                );
                const resolvedVariableNames = runtimeVariableNames.filter((variable) =>
                  defaults[variable]?.trim()
                );
                const unresolvedVariableNames = runtimeVariableNames.filter(
                  (variable) => !defaults[variable]?.trim()
                );
                const hasInputPlaceholder = userTemplateVariables.includes("input");

                return (
                  <div key={customFunction.id} className="space-y-2 rounded-md bg-surface p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <p className="text-xs text-foreground">
                          {customFunction.name || t("customFunction.untitledFunction")}
                        </p>
                        <p className={AI_SUBTITLE_CLASS}>
                          {customFunction.description || t("customFunction.noDescription")}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          className={AI_INLINE_BUTTON_CLASS}
                          onClick={() =>
                            handleCustomFunctionFieldChange(
                              customFunction.id,
                              "enabled",
                              !customFunction.enabled
                            )
                          }
                          disabled={!hasInputPlaceholder}
                        >
                          {customFunction.enabled
                            ? t("settings.enabled").toUpperCase()
                            : t("settings.disabled").toUpperCase()}
                        </button>
                        <button
                          type="button"
                          className={AI_DANGER_BUTTON_CLASS}
                          onClick={() => handleDeleteCustomFunction(customFunction.id)}
                        >
                          {t("common.delete").toUpperCase()}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      <div className="space-y-1">
                        <p className={AI_SUBTITLE_CLASS}>{t("customFunction.name")}</p>
                        <input
                          className={AI_INPUT_CLASS}
                          value={customFunction.name}
                          onChange={(event) =>
                            handleCustomFunctionFieldChange(
                              customFunction.id,
                              "name",
                              event.target.value
                            )
                          }
                          placeholder="Summarize for Chat"
                        />
                      </div>
                      <div className="space-y-1">
                        <p className={AI_SUBTITLE_CLASS}>{t("customFunction.description")}</p>
                        <input
                          className={AI_INPUT_CLASS}
                          value={customFunction.description}
                          onChange={(event) =>
                            handleCustomFunctionFieldChange(
                              customFunction.id,
                              "description",
                              event.target.value
                            )
                          }
                          placeholder={DEFAULT_CUSTOM_FUNCTION_DESCRIPTION}
                        />
                      </div>
                      <div className="space-y-1">
                        <p className={AI_SUBTITLE_CLASS}>{t("customFunction.provider")}</p>
                        <Select
                          value={customFunction.provider_instance_id}
                          onChange={(value) => {
                            const nextValue = String(value) === "__none__" ? null : String(value);
                            handleCustomFunctionFieldChange(
                              customFunction.id,
                              "provider_instance_id",
                              nextValue
                            );
                          }}
                          options={providerOptions}
                          placeholder={
                            isAiConfigReady
                              ? t("settings.selectProviderPlaceholder")
                              : t("settings.noProviderPlaceholder")
                          }
                          disabled={!isAiConfigReady}
                          className={AI_SELECT_CLASS}
                          menuClassName="border border-border/20"
                        />
                      </div>
                      <div className="space-y-1">
                        <p className={AI_SUBTITLE_CLASS}>{t("customFunction.systemPrompt")}</p>
                        <textarea
                          className={AI_TEXTAREA_CLASS}
                          value={customFunction.system_prompt_template}
                          onChange={(event) =>
                            handleCustomFunctionFieldChange(
                              customFunction.id,
                              "system_prompt_template",
                              event.target.value
                            )
                          }
                          placeholder={DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT}
                        />
                      </div>
                      <div className="space-y-1">
                        <p className={AI_SUBTITLE_CLASS}>
                          {t("customFunction.userPromptTemplate")}
                        </p>
                        <textarea
                          className={AI_TEXTAREA_CLASS}
                          value={customFunction.user_prompt_template}
                          onChange={(event) =>
                            handleCustomFunctionFieldChange(
                              customFunction.id,
                              "user_prompt_template",
                              event.target.value
                            )
                          }
                          placeholder={DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE}
                        />
                        <p className={AI_SUBTITLE_CLASS}>
                          {t("customFunction.inputHintPrefix")}
                          <code>{"{{input}}"}</code>
                          {t("customFunction.inputHintSuffix")}
                        </p>
                        {!hasInputPlaceholder && (
                          <div className="space-y-1 text-xs text-destructive">
                            <p>{t("customFunction.noInputRef")}</p>
                            <p>{t("customFunction.disabledUntilInputRef")}</p>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2 rounded-md border border-border/20 p-3">
                        <p className="text-xs text-foreground">
                          {t("customFunction.templateVariableChecks")}
                        </p>
                        <p className={AI_SUBTITLE_CLASS}>
                          {t("customFunction.detectedVariables")}{" "}
                          {allTemplateVariables.length > 0
                            ? allTemplateVariables.join(", ")
                            : t("common.none")}
                        </p>
                        <p className={AI_SUBTITLE_CLASS}>
                          {t("customFunction.runtimeInputRequired")}{" "}
                          {unresolvedVariableNames.length > 0
                            ? unresolvedVariableNames.join(", ")
                            : t("common.none")}
                        </p>
                        <p className={AI_SUBTITLE_CLASS}>
                          {t("customFunction.resolvedByDefaults")}{" "}
                          {resolvedVariableNames.length > 0
                            ? resolvedVariableNames.join(", ")
                            : t("common.none")}
                        </p>
                      </div>

                      {runtimeVariableNames.length > 0 && (
                        <div className="space-y-2 rounded-md border border-border/20 p-3">
                          <p className="text-xs text-foreground">
                            {t("customFunction.variableDefaults")}
                          </p>
                          {runtimeVariableNames.map((variableName) => (
                            <div key={`${customFunction.id}-${variableName}`} className="space-y-1">
                              <p className={AI_SUBTITLE_CLASS}>{variableName}</p>
                              <input
                                className={AI_INPUT_CLASS}
                                value={defaults[variableName] ?? ""}
                                onChange={(event) =>
                                  handleCustomFunctionVariableDefaultChange(
                                    customFunction.id,
                                    variableName,
                                    event.target.value
                                  )
                                }
                                placeholder={t("customFunction.defaultForVariable", {
                                  name: variableName,
                                })}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </ModalSection>

        <ModalSection className={SECTION_CLASS}>
          <ModalButton
            type="button"
            variant="surface"
            fullWidth={false}
            className={`${ACTION_BUTTON_CLASS} w-full justify-start`}
            onClick={handleOpenUserGuideFromSettings}
          >
            <UserGuide className="h-4 w-4" />
            {t("settings.userGuide")}
          </ModalButton>
          <div className={PANEL_CLASS}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm text-foreground">{t("settings.licenseStatus")}</p>
                <p className="text-xs text-foreground-variant mt-1">
                  {isPremium ? t("settings.proActive") : t("settings.freePlan")}
                </p>
              </div>
              <ModalButton
                type="button"
                variant="secondary"
                fullWidth={false}
                className="min-w-[128px] shrink-0 whitespace-nowrap px-3 py-2 gap-1 text-xs leading-none !rounded-sm"
                onClick={handleOpenLicenseManagerFromSettings}
              >
                {isPremium ? <CrownIcon className="h-4 w-4" /> : <KeyIcon className="h-4 w-4" />}
                {isPremium ? t("settings.viewLicense") : t("settings.activatePro")}
              </ModalButton>
            </div>
          </div>
        </ModalSection>
      </div>

      <ModalActions>
        <ModalButton type="button" variant="surface" onClick={handleModalClose}>
          {t("common.close")}
        </ModalButton>
      </ModalActions>
    </ModalTemplate>
  );
};

export default SettingsCenterModal;
