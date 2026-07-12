import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import { setActiveAsrProvider, setActiveLlmProvider, setCredential } from "../../../../lib/ipc";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { Select } from "../../../ui/Select";
import { STYLES, type AsrPresetId } from "../constants";
import { SettingRow, SectionTitle } from "./shared";
import { CredentialField } from "./CredentialField";
import { ProviderTools } from "./ProviderTools";
import { Toggle } from "../../../ui/Toggle";
import { StylePacks } from "./StylePacks";

export const LLM_PRESETS = [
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

export const ASR_PRESETS: ReadonlyArray<{ id: AsrPresetId; nameKey: string; baseUrl: string; model: string }> = [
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
];

export function Providers() {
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
  }, [prefs]);

  // ponytail: shared race-safe provider switch — LLM and ASR handlers are structurally identical.
  // updatePrefs already no-ops when prefs are null (HotkeySettingsContext line 112), so the
  // original `if (prefs)` guard was redundant — using the updater form also avoids stale closure.
  const switchTo = async <T extends string>(
    id: T,
    seqRef: { current: number },
    setLocal: Dispatch<SetStateAction<T>>,
    setCommitted: Dispatch<SetStateAction<T>>,
    committed: T,
    backendSet: (id: string) => Promise<void>,
    prefsKey: "activeLlmProvider" | "activeAsrProvider",
    credentials: Array<[string, string]>,
  ) => {
    setLocal(id);
    const seq = ++seqRef.current;
    let backendSwitched = false;
    try {
      await backendSet(id);
      backendSwitched = true;
      if (seq !== seqRef.current) return;
      await updatePrefs((current) => ({ ...current, [prefsKey]: id }));
      if (seq !== seqRef.current) return;
      for (const [account, value] of credentials) {
        await setCredential(account, value);
        if (seq !== seqRef.current) return;
      }
      setCommitted(id);
    } catch (err) {
      if (seq === seqRef.current && !backendSwitched) setLocal(committed);
      console.error("[settings] switch provider failed", err);
    }
  };

  const onLlmProviderChange = (id: LlmPresetId) => {
    const preset = LLM_PRESETS.find((p) => p.id === id);
    const creds: Array<[string, string]> = [];
    if (preset && preset.id !== "custom") {
      if (preset.baseUrl) creds.push(["ark.endpoint", preset.baseUrl]);
      if (preset.modelPlaceholder) creds.push(["ark.model_id", preset.modelPlaceholder]);
    }
    void switchTo(
      id,
      llmSwitchSeqRef,
      setLlmProvider,
      setCommittedLlmProvider,
      committedLlmProvider,
      setActiveLlmProvider,
      "activeLlmProvider",
      creds,
    );
  };

  const onLlmThinking = (enabled: boolean) => {
    if (!prefs) return;
    void updatePrefs((current) => ({ ...current, llmThinkingEnabled: enabled }));
  };

  const onAsrProviderChange = (id: AsrPresetId) => {
    const preset = ASR_PRESETS.find((p) => p.id === id);
    const creds: Array<[string, string]> = [];
    if (preset) {
      if (preset.baseUrl) creds.push(["asr.endpoint", preset.baseUrl]);
      if (preset.model) creds.push(["asr.model", preset.model]);
    }
    void switchTo(
      id,
      asrSwitchSeqRef,
      setAsrProvider,
      setCommittedAsrProvider,
      committedAsrProvider,
      setActiveAsrProvider,
      "activeAsrProvider",
      creds,
    );
  };

  const preset = LLM_PRESETS.find((p) => p.id === committedLlmProvider) ?? LLM_PRESETS[LLM_PRESETS.length - 1];
  const codexOAuthSelected = committedLlmProvider === "codex_oauth";
  const asrPreset = ASR_PRESETS.find((p) => p.id === committedAsrProvider);
  return (
    <>
      <div className={`${STYLES.aiCard} space-y-4`}>
        <div>
          <SectionTitle>{t("settings.providers.asrTitle")}</SectionTitle>
        </div>
        <div className={`${STYLES.aiCard} !bg-background space-y-2`}>
          <SettingRow label={t("settings.providers.providerLabel")} contentClassName="justify-end">
            <Select
              value={asrProvider}
              onChange={(next) => onAsrProviderChange(next as AsrPresetId)}
              options={ASR_PRESETS.map((p) => ({ value: p.id, label: t(`settings.providers.presets.${p.nameKey}`) }))}
              triggerClassName={STYLES.aiSelect}
            />
          </SettingRow>
          {committedAsrProvider === "volcengine" ?
            <>
              <CredentialField
                key={`${committedAsrProvider}:app_key`}
                label={t("settings.providers.volcengineAppKeyLabel")}
                account="volcengine.app_key"
                mono
                mask
              />
              <CredentialField
                key={`${committedAsrProvider}:access_key`}
                label={t("settings.providers.volcengineAccessKeyLabel")}
                account="volcengine.access_key"
                mono
                mask
              />
              <CredentialField
                key={`${committedAsrProvider}:resource_id`}
                label={t("settings.providers.volcengineResourceIdLabel")}
                account="volcengine.resource_id"
                mono
                placeholder={ASR_DEFAULT_RESOURCE_ID}
                defaultValue={ASR_DEFAULT_RESOURCE_ID}
              />
              <div className="text-xs text-foreground-variant">{t("settings.providers.volcengineMappingNote")}</div>
            </>
          : <>
              <CredentialField
                key={`${committedAsrProvider}:api_key`}
                label={t("settings.providers.apiKeyLabel")}
                account="asr.api_key"
                mono
                mask
              />
              <CredentialField
                key={`${committedAsrProvider}:endpoint`}
                label={t("settings.providers.baseUrlLabel")}
                account="asr.endpoint"
                placeholder={asrPreset?.baseUrl || "https://api.openai.com/v1"}
                defaultValue={asrPreset?.baseUrl || undefined}
              />
              <CredentialField
                key={`${committedAsrProvider}:model:${asrModelRevision}`}
                label={t("settings.providers.modelLabel")}
                account="asr.model"
                placeholder={asrPreset?.model || "whisper-1"}
              />
              {committedAsrProvider === "bailian" && (
                <>
                  <CredentialField
                    key={`${committedAsrProvider}:vocabulary_id`}
                    label={t("settings.providers.bailianVocabularyIdLabel")}
                    account="asr.vocabulary_id"
                    mono
                    placeholder="vocab-..."
                  />
                  <div className="text-xs text-foreground-variant">
                    {t("settings.providers.bailianVocabularyIdNote")}
                  </div>
                </>
              )}
              <ProviderTools
                kind="asr"
                modelAccount="asr.model"
                onModelSelected={() => setAsrModelRevision((v) => v + 1)}
              />
            </>
          }
        </div>
      </div>

      <div className={`${STYLES.aiCard} space-y-4`}>
        <div>
          <SectionTitle>{t("settings.providers.llmTitle")}</SectionTitle>
        </div>
        <div className={`${STYLES.aiCard} !bg-background space-y-2`}>
          <SettingRow label={t("settings.providers.providerLabel")} contentClassName="justify-end">
            <Select
              value={llmProvider}
              onChange={(next) => onLlmProviderChange(next as LlmPresetId)}
              options={LLM_PRESETS.map((p) => ({ value: p.id, label: t(`settings.providers.presets.${p.nameKey}`) }))}
              triggerClassName={STYLES.aiSelect}
            />
          </SettingRow>
          {codexOAuthSelected ?
            <div className="text-xs text-foreground-variant">{t("settings.providers.codexOAuthNotice")}</div>
          : <>
              <CredentialField
                key={`${committedLlmProvider}:api_key`}
                label={t("settings.providers.apiKeyLabel")}
                account="ark.api_key"
                mono
                mask
              />
              <CredentialField
                key={`${committedLlmProvider}:endpoint`}
                label={t("settings.providers.baseUrlLabel")}
                account="ark.endpoint"
                placeholder={preset.baseUrl || "https://your-endpoint/v1"}
              />
            </>
          }
          <CredentialField
            key={`${committedLlmProvider}:model:${llmModelRevision}`}
            label={t("settings.providers.modelLabel")}
            account="ark.model_id"
            placeholder={preset.modelPlaceholder || "model-name"}
            mono
            trailing={
              <div
                title={t("settings.providers.thinkingModeHint")}
                className="flex items-center gap-1 whitespace-nowrap"
              >
                <span className="text-xs text-foreground">{t("settings.providers.thinkingModeLabel")}</span>
                <Toggle on={prefs?.llmThinkingEnabled ?? false} onToggle={onLlmThinking} />
              </div>
            }
          />
          <ProviderTools
            key={committedLlmProvider}
            kind="llm"
            modelAccount="ark.model_id"
            onModelSelected={() => setLlmModelRevision((v) => v + 1)}
          />
        </div>
        <StylePacks />
      </div>
    </>
  );
}
