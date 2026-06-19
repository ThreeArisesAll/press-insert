import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { detectOS } from "../../../../components/WindowChrome";
import { setActiveAsrProvider, setActiveLlmProvider, setCredential } from "../../../../lib/ipc";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import Select from "../../../ui/Select";
import { STYLES, type AsrPresetId } from "../constants";
import { SettingRow, SectionTitle } from "./shared";
import { CredentialField } from "./CredentialField";
import { ProviderTools } from "./ProviderTools";
import { LlmThinking } from "./LlmThinking";

const LLM_PRESETS = [
  { id: "ark", nameKey: "ark", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", modelPlaceholder: "deepseek-v3-2" },
  {
    id: "deepseek",
    nameKey: "deepseek",
    baseUrl: "https://api.deepseek.com/v1",
    modelPlaceholder: "deepseek-v4-flash",
  },
  {
    id: "siliconflow",
    nameKey: "siliconflow",
    baseUrl: "https://api.siliconflow.cn/v1",
    modelPlaceholder: "Qwen/Qwen2.5-7B-Instruct",
  },
  { id: "openai", nameKey: "openai", baseUrl: "https://api.openai.com/v1", modelPlaceholder: "gpt-4o" },
  {
    id: "gemini",
    nameKey: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    modelPlaceholder: "gemini-2.5-flash",
  },
  { id: "codex_oauth", nameKey: "codexOAuth", baseUrl: "", modelPlaceholder: "gpt-5.3-codex-spark" },
  { id: "mimo", nameKey: "mimo", baseUrl: "https://api.xiaomimimo.com/v1", modelPlaceholder: "xiaomi/mimo-v2-flash" },
  { id: "cometapi", nameKey: "cometapi", baseUrl: "https://api.cometapi.com/v1", modelPlaceholder: "gpt-4o" },
  {
    id: "openrouterFree",
    nameKey: "openrouterFree",
    baseUrl: "https://openrouter.ai/api/v1",
    modelPlaceholder: "qwen/qwen3-coder:free",
  },
  {
    id: "alibabaCoding",
    nameKey: "alibabaCoding",
    baseUrl: "https://coding-intl.dashscope.aliyuncs.com/v1",
    modelPlaceholder: "qwen3-coder-plus",
  },
  {
    id: "codingPlanX",
    nameKey: "codingPlanX",
    baseUrl: "https://api.codingplanx.ai/v1",
    modelPlaceholder: "gpt-5-mini",
  },
  { id: "minimax", nameKey: "minimax", baseUrl: "https://api.minimaxi.com/v1", modelPlaceholder: "MiniMax-M3" },
  { id: "custom", nameKey: "custom", baseUrl: "", modelPlaceholder: "" },
] as const;

type LlmPresetId = (typeof LLM_PRESETS)[number]["id"];

const ASR_DEFAULT_RESOURCE_ID = "volc.seedasr.sauc.duration";

const ASR_PRESETS: ReadonlyArray<{ id: AsrPresetId; nameKey: string; baseUrl: string; model: string }> = [
  { id: "volcengine", nameKey: "asrVolcengine", baseUrl: "", model: "" },
  {
    id: "bailian",
    nameKey: "asrBailian",
    baseUrl: "wss://dashscope.aliyuncs.com/api-ws/v1/inference/",
    model: "fun-asr-realtime",
  },
  {
    id: "siliconflow",
    nameKey: "asrSiliconflow",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "FunAudioLLM/SenseVoiceSmall",
  },
  { id: "zhipu", nameKey: "asrZhipu", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-asr-2512" },
  { id: "groq", nameKey: "asrGroq", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo" },
  { id: "whisper", nameKey: "asrWhisper", baseUrl: "https://api.openai.com/v1", model: "whisper-1" },
  {
    id: "openrouter",
    nameKey: "asrOpenrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/whisper-large-v3-turbo",
  },
  { id: "xiaomi-mimo-asr", nameKey: "asrXiaomiMimo", baseUrl: "https://api.xiaomimimo.com/v1", model: "mimo-v2.5-asr" },
  { id: "foundry-local-whisper", nameKey: "asrFoundryLocalWhisper", baseUrl: "", model: "" },
  { id: "sherpa-onnx-local", nameKey: "asrSherpaOnnxLocal", baseUrl: "", model: "" },
];

export function ProvidersSection() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const [llmProvider, setLlmProvider] = useState<LlmPresetId>("ark");
  const [asrProvider, setAsrProvider] = useState<AsrPresetId>("volcengine");
  const [committedLlmProvider, setCommittedLlmProvider] = useState<LlmPresetId>("ark");
  const [committedAsrProvider, setCommittedAsrProvider] = useState<AsrPresetId>("volcengine");
  const llmSwitchSeqRef = useRef(0);
  const asrSwitchSeqRef = useRef(0);
  const [llmModelRevision, setLlmModelRevision] = useState(0);
  const [asrModelRevision, setAsrModelRevision] = useState(0);
  const os = detectOS();
  const visibleAsrPresets = ASR_PRESETS.filter((p) => p.id !== "foundry-local-whisper" && p.id !== "sherpa-onnx-local");

  useEffect(() => {
    if (!prefs) return;
    const knownLlm = LLM_PRESETS.find((x) => x.id === prefs.activeLlmProvider);
    const llmId = knownLlm ? knownLlm.id : "custom";
    setLlmProvider(llmId);
    setCommittedLlmProvider(llmId);
    const knownAsr = ASR_PRESETS.find((x) => x.id === prefs.activeAsrProvider);
    const asrId = knownAsr ? knownAsr.id : "volcengine";
    setAsrProvider(asrId);
    setCommittedAsrProvider(asrId);
  }, [prefs, os]);

  const onLlmProviderChange = async (id: LlmPresetId) => {
    setLlmProvider(id);
    const seq = ++llmSwitchSeqRef.current;
    let backendSwitched = false;
    try {
      await setActiveLlmProvider(id);
      backendSwitched = true;
      if (seq !== llmSwitchSeqRef.current) return;
      if (prefs) {
        const next = { ...prefs, activeLlmProvider: id };
        await updatePrefs(next);
        if (seq !== llmSwitchSeqRef.current) return;
      }
      const preset = LLM_PRESETS.find((p) => p.id === id);
      if (preset && preset.id !== "custom") {
        if (preset.baseUrl) {
          await setCredential("ark.endpoint", preset.baseUrl);
          if (seq !== llmSwitchSeqRef.current) return;
        }
        if (preset.modelPlaceholder) {
          await setCredential("ark.model_id", preset.modelPlaceholder);
          if (seq !== llmSwitchSeqRef.current) return;
        }
      }
      setCommittedLlmProvider(id);
    } catch (err) {
      if (seq === llmSwitchSeqRef.current) {
        if (!backendSwitched) {
          setLlmProvider(committedLlmProvider);
        }
      }
      console.error("[settings] switch LLM provider failed", err);
    }
  };

  const onLlmThinking = (enabled: boolean) => {
    if (!prefs) return;
    void updatePrefs((current) => ({ ...current, llmThinkingEnabled: enabled })).catch((error) => {
      console.error("[settings] failed to update LLM thinking mode", error);
    });
  };

  const onAsrProviderChange = async (id: AsrPresetId) => {
    setAsrProvider(id);
    const seq = ++asrSwitchSeqRef.current;
    let backendSwitched = false;
    try {
      await setActiveAsrProvider(id);
      backendSwitched = true;
      if (seq !== asrSwitchSeqRef.current) return;
      if (prefs) {
        const next = { ...prefs, activeAsrProvider: id };
        await updatePrefs(next);
        if (seq !== asrSwitchSeqRef.current) return;
      }
      const preset = ASR_PRESETS.find((p) => p.id === id);
      if (preset && preset.baseUrl) {
        await setCredential("asr.endpoint", preset.baseUrl);
        if (seq !== asrSwitchSeqRef.current) return;
      }
      if (preset && preset.model) {
        await setCredential("asr.model", preset.model);
        if (seq !== asrSwitchSeqRef.current) return;
      }
      setCommittedAsrProvider(id);
    } catch (err) {
      if (seq === asrSwitchSeqRef.current) {
        if (!backendSwitched) {
          setAsrProvider(committedAsrProvider);
        }
      }
      console.error("[settings] switch ASR provider failed", err);
    }
  };

  const preset = LLM_PRESETS.find((p) => p.id === committedLlmProvider) ?? LLM_PRESETS[LLM_PRESETS.length - 1];
  const codexOAuthSelected = committedLlmProvider === "codex_oauth";
  const asrPreset = visibleAsrPresets.find((p) => p.id === committedAsrProvider);
  return (
    <>
      <div className={STYLES.aiCard}>
        <div className="mb-2">
          <SectionTitle>{t("settings.providers.asrTitle")}</SectionTitle>
        </div>
        <div className="space-y-2">
          <SettingRow label={t("settings.providers.providerLabel")} contentClassName="justify-end">
            {(() => {
              const isLocked =
                committedAsrProvider === "foundry-local-whisper" || committedAsrProvider === "sherpa-onnx-local";
              const selectedValue: AsrPresetId = isLocked ? committedAsrProvider : asrProvider;
              const anomalousLocal: AsrPresetId | null =
                isLocked && !visibleAsrPresets.some((p) => p.id === committedAsrProvider) ? committedAsrProvider : null;
              const anomalousNameKey =
                anomalousLocal === "foundry-local-whisper" ? "asrFoundryLocalWhisper"
                : anomalousLocal === "sherpa-onnx-local" ? "asrSherpaOnnxLocal"
                : null;
              return (
                <div className="flex flex-col gap-1.5 items-start min-w-0">
                  <Select
                    value={selectedValue}
                    disabled={isLocked}
                    onChange={(next) => onAsrProviderChange(next as AsrPresetId)}
                    options={[
                      ...visibleAsrPresets.map((p) => ({
                        value: p.id,
                        label: t(`settings.providers.presets.${p.nameKey}`),
                      })),
                      ...(anomalousLocal && anomalousNameKey ?
                        [
                          {
                            value: anomalousLocal,
                            label: t(`settings.providers.presets.${anomalousNameKey}`),
                            disabled: true,
                          },
                        ]
                      : []),
                    ]}
                    className={`${STYLES.aiSelect} w-full max-w-[200px]`}
                    menuClassName="border border-border/20"
                  />
                  {isLocked && (
                    <div className="text-xs text-foreground-variant leading-snug">
                      {t("settings.providers.asrProviderTakenOver")}
                    </div>
                  )}
                </div>
              );
            })()}
          </SettingRow>
          {committedAsrProvider === "volcengine" ?
            <>
              <CredentialField
                contentClassName="justify-end"
                key={`${committedAsrProvider}:app_key`}
                label={t("settings.providers.volcengineAppKeyLabel")}
                account="volcengine.app_key"
                mono
                mask
              />
              <CredentialField
                contentClassName="justify-end"
                key={`${committedAsrProvider}:access_key`}
                label={t("settings.providers.volcengineAccessKeyLabel")}
                account="volcengine.access_key"
                mono
                mask
              />
              <CredentialField
                contentClassName="justify-end"
                key={`${committedAsrProvider}:resource_id`}
                label={t("settings.providers.volcengineResourceIdLabel")}
                account="volcengine.resource_id"
                mono
                placeholder={ASR_DEFAULT_RESOURCE_ID}
                defaultValue={ASR_DEFAULT_RESOURCE_ID}
              />
              <div className="text-xs text-foreground-variant leading-relaxed">
                {t("settings.providers.volcengineMappingNote")}
              </div>
            </>
          : committedAsrProvider === "foundry-local-whisper" || committedAsrProvider === "sherpa-onnx-local" ?
            null
          : <>
              <CredentialField
                contentClassName="justify-end"
                key={`${committedAsrProvider}:api_key`}
                label={t("settings.providers.apiKeyLabel")}
                account="asr.api_key"
                mono
                mask
              />
              <CredentialField
                contentClassName="justify-end"
                key={`${committedAsrProvider}:endpoint`}
                label={t("settings.providers.baseUrlLabel")}
                account="asr.endpoint"
                placeholder={asrPreset?.baseUrl || "https://api.openai.com/v1"}
                defaultValue={asrPreset?.baseUrl || undefined}
              />
              <CredentialField
                contentClassName="justify-end"
                key={`${committedAsrProvider}:model:${asrModelRevision}`}
                label={t("settings.providers.modelLabel")}
                account="asr.model"
                placeholder={asrPreset?.model || "whisper-1"}
              />
              {committedAsrProvider === "bailian" && (
                <>
                  <CredentialField
                    contentClassName="justify-end"
                    key={`${committedAsrProvider}:vocabulary_id`}
                    label={t("settings.providers.bailianVocabularyIdLabel")}
                    account="asr.vocabulary_id"
                    mono
                    placeholder="vocab-..."
                  />
                  <div className="text-xs text-foreground-variant leading-relaxed">
                    {t("settings.providers.bailianVocabularyIdNote")}
                  </div>
                </>
              )}
              <ProviderTools
                contentClassName="justify-end"
                kind="asr"
                modelAccount="asr.model"
                onModelSelected={() => setAsrModelRevision((v) => v + 1)}
              />
            </>
          }
        </div>
      </div>

      <div className={STYLES.aiCard}>
        <div className="mb-2">
          <SectionTitle>{t("settings.providers.llmTitle")}</SectionTitle>
        </div>
        <div className="space-y-2">
          <SettingRow label={t("settings.providers.providerLabel")} contentClassName="justify-end">
            <Select
              value={llmProvider}
              onChange={(next) => onLlmProviderChange(next as LlmPresetId)}
              options={LLM_PRESETS.map((p) => ({ value: p.id, label: t(`settings.providers.presets.${p.nameKey}`) }))}
              className={`${STYLES.aiSelect} w-full max-w-[200px]`}
              menuClassName="border border-border/20"
            />
          </SettingRow>
          {codexOAuthSelected ?
            <div className="text-xs text-foreground-variant leading-relaxed">
              {t("settings.providers.codexOAuthNotice")}
            </div>
          : <>
              <CredentialField
                contentClassName="justify-end"
                key={`${committedLlmProvider}:api_key`}
                label={t("settings.providers.apiKeyLabel")}
                account="ark.api_key"
                mono
                mask
              />
              <CredentialField
                contentClassName="justify-end"
                key={`${committedLlmProvider}:endpoint`}
                label={t("settings.providers.baseUrlLabel")}
                account="ark.endpoint"
                placeholder={preset.baseUrl || "https://your-endpoint/v1"}
              />
            </>
          }
          <CredentialField
            contentClassName="justify-end"
            key={`${committedLlmProvider}:model:${llmModelRevision}`}
            label={t("settings.providers.modelLabel")}
            account="ark.model_id"
            placeholder={preset.modelPlaceholder || "model-name"}
            mono
            trailing={<LlmThinking enabled={prefs?.llmThinkingEnabled ?? false} onToggle={onLlmThinking} />}
          />
          <ProviderTools
            contentClassName="justify-end"
            key={committedLlmProvider}
            kind="llm"
            modelAccount="ark.model_id"
            onModelSelected={() => setLlmModelRevision((v) => v + 1)}
          />
        </div>
      </div>
    </>
  );
}
