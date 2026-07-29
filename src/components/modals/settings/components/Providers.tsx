import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import providerPresets from "../../../../providerPresets.json";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { Select } from "../../ui/Select";
import { STYLES } from "../constants";
import { SettingRow, SectionTitle } from "./shared";
import { CredentialField } from "./CredentialField";
import { ProviderTools } from "./ProviderTools";
import { Toggle } from "../../ui/Toggle";
import { StylePacks } from "./StylePacks";

interface ProviderPreset {
  id: string;
  nameKey: string;
  baseUrl: string;
  model: string;
  resourceId?: string;
}

export const LLM_PRESETS: ProviderPreset[] = providerPresets.llm;
export const ASR_PRESETS: ProviderPreset[] = providerPresets.asr;

type LlmPresetId = string;
type AsrPresetId = string;

export function Providers() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const [llmProvider, setLlmProvider] = useState<LlmPresetId>("ark");
  const [asrProvider, setAsrProvider] = useState<AsrPresetId>("volcengine");
  const [committedLlmProvider, setCommittedLlmProvider] = useState<LlmPresetId>("ark");
  const [committedAsrProvider, setCommittedAsrProvider] = useState<AsrPresetId>("volcengine");
  const llmSwitchSeqRef = useRef(0);
  const asrSwitchSeqRef = useRef(0);
  const pendingLlmProviderRef = useRef<string | null>(null);
  const pendingAsrProviderRef = useRef<string | null>(null);
  const [llmModelRevision, setLlmModelRevision] = useState(0);
  const [asrModelRevision, setAsrModelRevision] = useState(0);

  useEffect(() => {
    if (!prefs) return;
    const knownLlm = LLM_PRESETS.find((x) => x.id === prefs.activeLlmProvider);
    const llmId = knownLlm ? knownLlm.id : "custom";
    if (pendingLlmProviderRef.current !== prefs.activeLlmProvider) {
      setLlmProvider(llmId);
      setCommittedLlmProvider(llmId);
    }
    const knownAsr = ASR_PRESETS.find((x) => x.id === prefs.activeAsrProvider);
    const asrId = knownAsr ? knownAsr.id : "volcengine";
    if (pendingAsrProviderRef.current !== prefs.activeAsrProvider) {
      setAsrProvider(asrId);
      setCommittedAsrProvider(asrId);
    }
  }, [prefs]);

  const switchTo = async <T extends string>(
    id: T,
    seqRef: { current: number },
    setLocal: Dispatch<SetStateAction<T>>,
    setCommitted: Dispatch<SetStateAction<T>>,
    committed: T,
    pendingRef: { current: string | null },
    prefsKey: "activeLlmProvider" | "activeAsrProvider",
  ) => {
    setLocal(id);
    pendingRef.current = id;
    const seq = ++seqRef.current;
    try {
      const saved = await updatePrefs((current) => ({ ...current, [prefsKey]: id }));
      if (seq !== seqRef.current) return;
      pendingRef.current = null;
      if (saved) {
        setCommitted(id);
      } else {
        setLocal(committed);
      }
    } catch (err) {
      if (seq === seqRef.current) {
        pendingRef.current = null;
        setLocal(committed);
      }
      console.error("[settings] switch provider failed", err);
    }
  };

  const onLlmProviderChange = (id: LlmPresetId) => {
    void switchTo(
      id,
      llmSwitchSeqRef,
      setLlmProvider,
      setCommittedLlmProvider,
      committedLlmProvider,
      pendingLlmProviderRef,
      "activeLlmProvider",
    );
  };

  const onLlmThinking = (enabled: boolean) => {
    if (!prefs) return;
    void updatePrefs((current) => ({ ...current, llmThinkingEnabled: enabled }));
  };

  const onAsrProviderChange = (id: AsrPresetId) => {
    void switchTo(
      id,
      asrSwitchSeqRef,
      setAsrProvider,
      setCommittedAsrProvider,
      committedAsrProvider,
      pendingAsrProviderRef,
      "activeAsrProvider",
    );
  };

  const preset = LLM_PRESETS.find((p) => p.id === committedLlmProvider) ?? LLM_PRESETS[LLM_PRESETS.length - 1];
  const codexOAuthSelected = committedLlmProvider === "codex_oauth";
  const asrPreset = ASR_PRESETS.find((p) => p.id === committedAsrProvider);
  return (
    <>
      <div className={`${STYLES.aiCard} space-y-4`}>
        <SectionTitle>{t("settings.providers.asrTitle")}</SectionTitle>
        <div className={`${STYLES.aiCardInner} space-y-2`}>
          <SettingRow label={t("settings.providers.providerLabel")} contentClassName="justify-end">
            <Select
              value={asrProvider}
              onChange={(next) => onAsrProviderChange(next as AsrPresetId)}
              options={ASR_PRESETS.map((p) => ({ value: p.id, label: t(`settings.providers.presets.${p.nameKey}`) }))}
              triggerClassName={`${STYLES.aiSelect} w-full`}
            />
          </SettingRow>
          {committedAsrProvider === "volcengine" ?
            <>
              <CredentialField
                key={`${committedAsrProvider}:app_key`}
                label={t("settings.providers.volcengineAppKeyLabel")}
                account="volcengine.app_key"
                provider={committedAsrProvider}
                mono
                mask
              />
              <CredentialField
                key={`${committedAsrProvider}:access_key`}
                label={t("settings.providers.volcengineAccessKeyLabel")}
                account="volcengine.access_key"
                provider={committedAsrProvider}
                mono
                mask
              />
              <CredentialField
                key={`${committedAsrProvider}:resource_id`}
                label={t("settings.providers.volcengineResourceIdLabel")}
                account="volcengine.resource_id"
                provider={committedAsrProvider}
                mono
                placeholder={asrPreset?.resourceId}
              />
              <div className="text-xs text-foreground-variant">{t("settings.providers.volcengineMappingNote")}</div>
            </>
          : <>
              <CredentialField
                key={`${committedAsrProvider}:api_key`}
                label={t("settings.providers.apiKeyLabel")}
                account="asr.api_key"
                provider={committedAsrProvider}
                mono
                mask
              />
              <CredentialField
                key={`${committedAsrProvider}:endpoint`}
                label={t("settings.providers.baseUrlLabel")}
                account="asr.endpoint"
                provider={committedAsrProvider}
                placeholder={asrPreset?.baseUrl || "https://api.openai.com/v1"}
              />
              <CredentialField
                key={`${committedAsrProvider}:model:${asrModelRevision}`}
                label={t("settings.providers.modelLabel")}
                account="asr.model"
                provider={committedAsrProvider}
                placeholder={asrPreset?.model || "whisper-1"}
              />
              {committedAsrProvider === "bailian" && (
                <>
                  <CredentialField
                    key={`${committedAsrProvider}:vocabulary_id`}
                    label={t("settings.providers.bailianVocabularyIdLabel")}
                    account="asr.vocabulary_id"
                    provider={committedAsrProvider}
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
                provider={committedAsrProvider}
                modelAccount="asr.model"
                onModelSelected={() => setAsrModelRevision((v) => v + 1)}
              />
            </>
          }
        </div>
      </div>

      <div className={`${STYLES.aiCard} space-y-4`}>
        <SectionTitle>{t("settings.providers.llmTitle")}</SectionTitle>
        <div className={`${STYLES.aiCardInner} space-y-2`}>
          <SettingRow label={t("settings.providers.providerLabel")} contentClassName="justify-end">
            <Select
              value={llmProvider}
              onChange={(next) => onLlmProviderChange(next as LlmPresetId)}
              options={LLM_PRESETS.map((p) => ({ value: p.id, label: t(`settings.providers.presets.${p.nameKey}`) }))}
              triggerClassName={`${STYLES.aiSelect} w-full`}
            />
          </SettingRow>
          {codexOAuthSelected ?
            <div className="text-xs text-foreground-variant">{t("settings.providers.codexOAuthNotice")}</div>
          : <>
              <CredentialField
                key={`${committedLlmProvider}:api_key`}
                label={t("settings.providers.apiKeyLabel")}
                account="ark.api_key"
                provider={committedLlmProvider}
                mono
                mask
              />
              <CredentialField
                key={`${committedLlmProvider}:endpoint`}
                label={t("settings.providers.baseUrlLabel")}
                account="ark.endpoint"
                provider={committedLlmProvider}
                placeholder={preset.baseUrl || "https://your-endpoint/v1"}
              />
            </>
          }
          <CredentialField
            key={`${committedLlmProvider}:model:${llmModelRevision}`}
            label={t("settings.providers.modelLabel")}
            account="ark.model_id"
            provider={committedLlmProvider}
            placeholder={preset.model || "model-name"}
            mono
            trailing={
              <div
                title={t("settings.providers.thinkingModeHint")}
                className="flex items-center gap-1.5 whitespace-nowrap"
              >
                <span className="text-xs text-foreground">{t("settings.providers.thinkingModeLabel")}</span>
                <Toggle on={prefs?.llmThinkingEnabled ?? false} onToggle={onLlmThinking} />
              </div>
            }
          />
          <ProviderTools
            key={committedLlmProvider}
            kind="llm"
            provider={committedLlmProvider}
            modelAccount="ark.model_id"
            onModelSelected={() => setLlmModelRevision((v) => v + 1)}
          />
        </div>
        <StylePacks />
      </div>
    </>
  );
}
