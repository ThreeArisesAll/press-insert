// Services → AI Providers: LLM polishing models + ASR speech-to-text two cards.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../../components/Icon";
import { detectOS } from "../../../../components/WindowChrome";
import {
  listProviderModels,
  readCredential,
  setActiveAsrProvider,
  setActiveLlmProvider,
  setCredential,
  validateProviderCredentials,
} from "../../../../lib/ipc";
import { emitSaved } from "../../../../lib/savedEvent";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import Select from "../../../ui/Select";
import { STYLES } from "../constants";
import { SettingRow, SectionTitle, Toggle, type AsrPresetId } from "./shared";

const ICON_BTN_CLASS =
  "inline-flex items-center justify-center w-8 h-8 border border-border/40 rounded-sm bg-surface-variant text-foreground-variant shrink-0 transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat";

function LlmThinkingToggle({ enabled, onToggle }: { enabled: boolean; onToggle: (next: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <div
      title={t("settings.providers.thinkingModeHint")}
      className="flex items-center gap-1.5 pl-0.5 whitespace-nowrap"
    >
      <span className="text-[11.5px] text-foreground-variant">{t("settings.providers.thinkingModeLabel")}</span>
      <Toggle on={enabled} onToggle={onToggle} />
      <span className={`text-[11.5px] ${enabled ? "text-secondary" : "text-foreground-variant"}`}>
        {enabled ? t("settings.providers.thinkingModeOn") : t("settings.providers.thinkingModeOff")}
      </span>
    </div>
  );
}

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
    // Google's official Gemini API (native generateContent, not OpenAI-compatible shim).
    // baseUrl trailing /v1beta is the currently Generally Available path (ai.google.dev/api).
    // Backend llm_gemini.rs constructs `{baseUrl}/models/{model}:generateContent`,
    // and applies Gemini native-channel-level thinkingConfig to disable or reduce thinking — no model adaptation table maintained on frontend.
    // Model list fetched via ProviderTools "Fetch Models" button,
    // commands.rs::fetch_provider_models recognizes generativelanguage domain and parses as Gemini shape.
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
  {
    // MiniMax domestic open platform (minimaxi.com), OpenAI-compatible /v1/chat/completions.
    // M3 has thinking enabled by default, can be disabled via `thinking.type = disabled`.
    // provider_id hits MiniMaxThinking branch in backend polish.rs::openai_compatible_thinking_control
    // when "minimax" is matched — sends disabled when off, adaptive when on.
    // When connected via "custom" preset, recognized by base_url containing "minimax" as fallback, see polish.rs.
    // Docs: https://platform.minimaxi.com/docs/api-reference/text-chat-openai#thinking-control
    id: "minimax",
    nameKey: "minimax",
    baseUrl: "https://api.minimaxi.com/v1",
    modelPlaceholder: "MiniMax-M3",
  },
  { id: "custom", nameKey: "custom", baseUrl: "", modelPlaceholder: "" },
] as const;

type LlmPresetId = (typeof LLM_PRESETS)[number]["id"];

const ASR_DEFAULT_RESOURCE_ID = "volc.seedasr.sauc.duration";

// `volcengine` / `bailian` use self-built streaming clients; others use OpenAI-compatible
// `/audio/transcriptions` (`coordinator.rs::is_whisper_compatible_provider`).
// To add a new compatible provider:
//   1. Add entry `{ id, nameKey, baseUrl, model }` here;
//   2. If using Whisper protocol, add same id to `coordinator.rs::is_whisper_compatible_provider`;
//      if proprietary protocol, add independent ASR client and provider kind;
//   3. Add text in i18n at `settings.providers.presets.<nameKey>`.
// `AsrPresetId` is defined in settings/shared.tsx, shared by LocalModelSection / ProvidersSection.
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
  // OpenRouter's /audio/transcriptions uses application/json + base64 (issue #582).
  // Backend coordinator.rs::whisper_request_format switches to OpenRouterJson encoding for this id.
  {
    id: "openrouter",
    nameKey: "asrOpenrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/whisper-large-v3-turbo",
  },
  // Xiaomi MiMo ASR uses /chat/completions + input_audio per official docs, not
  // Whisper /audio/transcriptions; handled by the dedicated asr/mimo.rs client.
  { id: "xiaomi-mimo-asr", nameKey: "asrXiaomiMimo", baseUrl: "https://api.xiaomimimo.com/v1", model: "mimo-v2.5-asr" },
  { id: "foundry-local-whisper", nameKey: "asrFoundryLocalWhisper", baseUrl: "", model: "" },
  // Local engines (Foundry / sherpa-onnx): no baseUrl/model config needed.
  // Model download and switching is in "Advanced → Local Models".
  { id: "sherpa-onnx-local", nameKey: "asrSherpaOnnxLocal", baseUrl: "", model: "" },
];

export function ProvidersSection() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  // `*Provider` immediately follows <select> changes (controlled component must reflect user input in real time);
  // `committed*Provider` determines CredentialField's key, committing only after the backend active
  // switch + default value write completes. Splitting them satisfies both:
  //   - <select> immediately shows user's choice (issue #220 P2: codex pointed out controlled select shouldn't wait for await)
  //   - CredentialField doesn't remount before backend active switch finishes (issue #219: avoid reading stale entry)
  // `*SwitchSeq` is the stale-write guard: when user double-clicks within 100ms, the earlier request arriving late
  // won't overwrite the later commit.
  const [llmProvider, setLlmProvider] = useState<LlmPresetId>("ark");
  const [asrProvider, setAsrProvider] = useState<AsrPresetId>("volcengine");
  const [committedLlmProvider, setCommittedLlmProvider] = useState<LlmPresetId>("ark");
  const [committedAsrProvider, setCommittedAsrProvider] = useState<AsrPresetId>("volcengine");
  const llmSwitchSeqRef = useRef(0);
  const asrSwitchSeqRef = useRef(0);
  const [llmModelRevision, setLlmModelRevision] = useState(0);
  const [asrModelRevision, setAsrModelRevision] = useState(0);
  const os = detectOS();
  // Main ASR dropdown lists cloud options only; local inference (foundry-local-whisper /
  // sherpa-onnx-local) moved to "Advanced → Local Models" to prevent new users from accidentally enabling CPU inference.
  const visibleAsrPresets = ASR_PRESETS.filter((p) => p.id !== "foundry-local-whisper" && p.id !== "sherpa-onnx-local");

  useEffect(() => {
    if (!prefs) return;
    const knownLlm = LLM_PRESETS.find((x) => x.id === prefs.activeLlmProvider);
    const llmId = knownLlm ? knownLlm.id : "custom";
    setLlmProvider(llmId);
    setCommittedLlmProvider(llmId);
    // ASR lookup in ALL ASR_PRESETS (not visibleAsrPresets) — even though local options
    // are hidden from the dropdown, if the user previously enabled a local engine in "Advanced",
    // the main card still needs to recognize that active is local and render the "Using local ASR" notice.
    const knownAsr = ASR_PRESETS.find((x) => x.id === prefs.activeAsrProvider);
    const asrId = knownAsr ? knownAsr.id : "volcengine";
    setAsrProvider(asrId);
    setCommittedAsrProvider(asrId);
  }, [prefs, os]);

  // issue #219 / #220 P2:
  //   1. Immediately setLlmProvider — controlled <select> must reflect user's latest choice.
  //   2. Sequence guard each await: when user double-clicks, late-arriving old requests won't overwrite new choice.
  //   3. Only setCommittedLlmProvider after CredentialField remounts to read new entry,
  //      at which point backend root.active.llm is already the id, lookup_account hits the correct entry.
  //   4. endpoint/model defaults only fill when that provider's field is empty, not overwriting user custom values.
  const onLlmProviderChange = async (id: LlmPresetId) => {
    setLlmProvider(id);
    const seq = ++llmSwitchSeqRef.current;
    emitSaved("saving", t("common.saving"));
    // Whether backend active.llm has switched to id — determines rollback target on failure.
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
      // Bug fix: all LLM providers share `ark.endpoint` / `ark.model_id` credential slots
      // (persistence.rs doesn't do per-provider isolation). Old logic only filled defaults when slot was empty,
      // so when an old user switched preset, the slot already had old values — dropdown showed the switch,
      // but polish still called the old endpoint. Changed: switching to any non-custom preset forces override
      // of endpoint and model to the preset's defaults, making the "switch" actually take effect.
      // Custom preset has no defaults, skip.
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
      emitSaved("saved", t("common.saved"));
    } catch (err) {
      // Sequence guard: only flip to failed + rollback dropdown if this call is still the latest;
      // an older call's emitSaved('saving') would have been overwritten by a newer call's emitSaved, don't interfere.
      if (seq === llmSwitchSeqRef.current) {
        emitSaved("failed", t("common.operationFailed"));
        // Only rollback when the backend switch itself failed (active.llm still old) — dropdown should match backend.
        // If backend switched to id but prefs/credential write failed later, keeping dropdown at id (matching backend)
        // is less misleading than rolling back to show old in dropdown while backend is new.
        if (!backendSwitched) {
          setLlmProvider(committedLlmProvider);
        }
      }
      // No longer rethrow: this handler is fire-and-forget as Select onChange,
      // rethrow would become unhandled promise rejection. Error already emitted via emitSaved + logged.
      console.error("[settings] switch LLM provider failed", err);
    }
  };

  const onLlmThinkingToggle = (enabled: boolean) => {
    if (!prefs) return;
    void updatePrefs((current) => ({ ...current, llmThinkingEnabled: enabled })).catch((error) => {
      console.error("[settings] failed to update LLM thinking mode", error);
      emitSaved("failed", t("common.operationFailed"));
    });
  };

  const onAsrProviderChange = async (id: AsrPresetId) => {
    setAsrProvider(id);
    const seq = ++asrSwitchSeqRef.current;
    emitSaved("saving", t("common.saving"));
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
      // asr.endpoint / asr.model are shared credential slots across all ASR vendors (persistence.rs
      // has no per-provider isolation). Only filling defaults when slot is empty meant old users switching
      // from vendor A to B would still have A's endpoint/model in the slot — dropdown switched, but
      // requests still went to A. Changed: switching to any preset with defaults forces override,
      // making the switch take real effect. volcengine uses separate credentials, local engines
      // have no baseUrl, both are naturally skipped by the if guard. Same fix pattern as onLlmProviderChange.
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
      emitSaved("saved", t("common.saved"));
    } catch (err) {
      // seq guard + rollback + no rethrow, same as onLlmProviderChange.
      if (seq === asrSwitchSeqRef.current) {
        emitSaved("failed", t("common.operationFailed"));
        // Same as onLlmProviderChange: only rollback when backend switch itself failed.
        if (!backendSwitched) {
          setAsrProvider(committedAsrProvider);
        }
      }
      console.error("[settings] switch ASR provider failed", err);
    }
  };

  // preset determines placeholder and default — must follow committed*Provider,
  // otherwise the controlled <select> immediately switches to new vendor, but credential fields
  // still display old entry, and placeholder would flash before actual data arrives, visually misaligned.
  const preset = LLM_PRESETS.find((p) => p.id === committedLlmProvider) ?? LLM_PRESETS[LLM_PRESETS.length - 1];
  const codexOAuthSelected = committedLlmProvider === "codex_oauth";
  const asrPreset = visibleAsrPresets.find((p) => p.id === committedAsrProvider);
  return (
    <>
      <div className="text-[11.5px] text-foreground-variant leading-relaxed mb-2.5">
        {t("settings.providers.credentialStorageNotice")}
      </div>
      <div className={STYLES.aiCard}>
        <div className="mb-2.5">
          <SectionTitle>{t("settings.providers.asrTitle")}</SectionTitle>
        </div>
        {/* Dropdown shows cloud options only; when local engine is active, it's locked and a
            "ASR provider taken over" notice is shown below. Notice hidden when not active. */}
        <SettingRow label={t("settings.providers.providerLabel")}>
          {(() => {
            const isLocked =
              committedAsrProvider === "foundry-local-whisper" || committedAsrProvider === "sherpa-onnx-local";
            const selectedValue: AsrPresetId = isLocked ? committedAsrProvider : asrProvider;
            // Cross-machine sync anomaly fallback: when committed is local but not in visibleAsrPresets,
            // the controlled select would fall back to first item creating a false positive —
            // add a disabled option so select can find the current value.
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
                  <div className="text-[11px] text-foreground-variant leading-snug">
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
            <div className="mt-0.5 text-[11.5px] text-foreground-variant leading-relaxed">
              {t("settings.providers.volcengineMappingNote")}
            </div>
          </>
        : committedAsrProvider === "foundry-local-whisper" || committedAsrProvider === "sherpa-onnx-local" ?
          // User is already using local ASR — the "ASR provider taken over" line in the dropdown row
          // already explains "switch or disable in Advanced", no need to repeat in body.
          // Model management UI's only entry point is <LocalAsr embedded /> in "Advanced → Local Models".
          null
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
                <div className="mt-0.5 text-[11.5px] text-foreground-variant leading-relaxed">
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

      <div className={STYLES.aiCard}>
        <div className="mb-2.5">
          <SectionTitle>{t("settings.providers.llmTitle")}</SectionTitle>
        </div>
        {/* desc removed — "After selection, Base URL default value will be auto-filled" would wrap to two lines
            in the 180px label column, causing "font alone on its own line" visually.
            The dropdown itself already expresses "switching" meaning, desc was redundant. */}
        <SettingRow label={t("settings.providers.providerLabel")}>
          <Select
            value={llmProvider}
            onChange={(next) => onLlmProviderChange(next as LlmPresetId)}
            options={LLM_PRESETS.map((p) => ({ value: p.id, label: t(`settings.providers.presets.${p.nameKey}`) }))}
            className={`${STYLES.aiSelect} w-full max-w-[200px]`}
            menuClassName="border border-border/20"
          />
        </SettingRow>
        {codexOAuthSelected ?
          <div className="text-[11.5px] text-foreground-variant leading-relaxed my-0.5 mb-2.5">
            {t("settings.providers.codexOAuthNotice")}
          </div>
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
          trailing={<LlmThinkingToggle enabled={prefs?.llmThinkingEnabled ?? false} onToggle={onLlmThinkingToggle} />}
        />
        <ProviderTools
          key={committedLlmProvider}
          kind="llm"
          modelAccount="ark.model_id"
          onModelSelected={() => setLlmModelRevision((v) => v + 1)}
        />
      </div>
    </>
  );
}

type ProviderToolStatus = "idle" | "loading" | "success" | "empty" | "error";

function ProviderTools({
  kind,
  modelAccount,
  onModelSelected,
}: {
  kind: "llm" | "asr";
  modelAccount: string;
  onModelSelected: () => void;
}) {
  const { t } = useTranslation();
  const [models, setModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [status, setStatus] = useState<ProviderToolStatus>("idle");
  const [message, setMessage] = useState("");

  const setResult = (next: ProviderToolStatus, nextMessage: string) => {
    setStatus(next);
    setMessage(nextMessage);
  };

  const validate = async () => {
    setModels([]);
    setSelectedModel("");
    setResult("loading", t("settings.providers.validating"));
    try {
      const result = await validateProviderCredentials(kind);
      setResult(
        result.ok ? "success" : "error",
        t(result.ok ? "settings.providers.validateSuccess" : "settings.providers.validateFailed"),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if ((kind === "llm" && message === "llmModelMissing") || (kind === "asr" && message === "asrModelMissing")) {
        setResult("empty", t("settings.providers.modelMissing"));
        return;
      }
      if (message === "modelsEmpty") {
        setResult("empty", t("settings.providers.modelsEmpty"));
        return;
      }
      setResult("error", providerErrorMessage(error, t));
    }
  };

  const loadModels = async () => {
    setResult("loading", t("settings.providers.loadingModels"));
    try {
      const result = await listProviderModels(kind);
      setModels(result.models);
      if (result.models.length === 0) {
        setResult("empty", t("settings.providers.modelsEmpty"));
      } else {
        setSelectedModel("");
        setResult("success", t("settings.providers.modelsLoaded", { count: result.models.length }));
      }
    } catch (error) {
      setModels([]);
      setResult("error", providerErrorMessage(error, t));
    }
  };

  const applyModel = async (model: string) => {
    setResult("loading", t("common.saving"));
    try {
      await setCredential(modelAccount, model);
      setSelectedModel(model);
      onModelSelected();
      setResult("success", t("settings.providers.modelSaved", { model }));
    } catch (error) {
      setResult("error", providerErrorMessage(error, t));
    }
  };

  return (
    <SettingRow label={t("settings.providers.toolsLabel")}>
      <div className="flex flex-col gap-2 w-full max-w-[420px]">
        <div className="flex gap-1.5 items-center flex-wrap">
          <button onClick={validate} className={STYLES.aiInlineButton} disabled={status === "loading"}>
            {t("settings.providers.validate")}
          </button>
          <button onClick={loadModels} className={STYLES.aiInlineButton} disabled={status === "loading"}>
            {t("settings.providers.fetchModels")}
          </button>
          {models.length > 0 && (
            <Select
              value={selectedModel}
              onChange={applyModel}
              disabled={status === "loading"}
              options={models.map((model) => ({ value: model, label: model }))}
              placeholder={t("settings.providers.selectModel")}
              className={`${STYLES.aiSelect} max-w-[220px]`}
              menuClassName="border border-border/20"
            />
          )}
        </div>
        {message && (
          <span
            className={`text-[11px] leading-snug ${
              status === "error" ? "text-destructive"
              : status === "empty" ? "text-foreground-variant"
              : "text-secondary"
            }`}
          >
            {message}
          </span>
        )}
      </div>
    </SettingRow>
  );
}

function providerErrorMessage(error: unknown, t: ReturnType<typeof useTranslation>["t"]): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith("providerHttpStatus:")) {
    return t("settings.providers.providerHttpStatus", { status: message.split(":")[1] || "?" });
  }
  if (message === "endpointMustUseHttps") return t("settings.providers.endpointMustUseHttps");
  if (message === "endpointInvalid") return t("settings.providers.endpointInvalid");
  if (message === "providerResponseTooLarge") return t("settings.providers.responseTooLarge");
  if (message === "asrInvalidJson") return t("settings.providers.asrInvalidJson");
  if (message === "asrMissingTextField") return t("settings.providers.asrMissingTextField");
  if (message === "providerNetworkError") return t("common.networkError");
  if (message === "providerReadResponseFailed" || message === "providerClientInitFailed")
    return t("common.operationFailed");
  if (message === "providerRequestTimeout") return t("settings.providers.requestTimeout");
  if (message.includes("API Key")) return t("settings.providers.apiKeyMissing");
  if (message.includes("Endpoint")) return t("settings.providers.endpointMissing");
  if (message.includes("timeout") || message.includes("超时")) return t("settings.providers.requestTimeout");
  return t("common.operationFailed");
}

type CredentialFieldStatus = "idle" | "saving" | "saved" | "readError" | "saveError" | "copied" | "copyError";

interface CredentialFieldProps {
  label: string;
  account: string;
  placeholder?: string;
  mono?: boolean;
  mask?: boolean;
  defaultValue?: string;
  trailing?: ReactNode;
}

function CredentialField({ label, account, placeholder, mono, mask, defaultValue, trailing }: CredentialFieldProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<CredentialFieldStatus>("idle");
  const debounceRef = useRef<number | null>(null);
  const statusRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setDirty(false);
    setStatus("idle");
    setValue("");
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    readCredential(account)
      .then((v) => {
        if (cancelled) return;
        setValue(v ?? "");
        setLoaded(true);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("[settings] failed to read credential", account, error);
        setLoaded(true);
        setStatus("readError");
      });
    return () => {
      cancelled = true;
    };
  }, [account]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (statusRef.current) clearTimeout(statusRef.current);
    };
  }, []);

  // Refactor: except for readError (persistent error, field unavailable indicator stays next to input), all
  // saving / saved / saveError / copied / copyError go to the top-right SavedToast via emitSaved.
  // Original inline text was too cramped and inconsistent with other pages' toast style.
  const showTemporaryStatus = (next: CredentialFieldStatus) => {
    if (next === "saving") {
      emitSaved("saving", t("common.saving"));
    } else if (next === "saved") {
      emitSaved("saved", t("common.saved"));
    } else if (next === "saveError") {
      emitSaved("failed", t("common.operationFailed"));
    } else if (next === "copied") {
      emitSaved("saved", t("common.copied"));
    } else if (next === "copyError") {
      emitSaved("failed", t("common.operationFailed"));
    }
    setStatus(next);
    if (statusRef.current) clearTimeout(statusRef.current);
    statusRef.current = window.setTimeout(() => setStatus("idle"), 1600);
  };

  const save = async (v: string, force = false) => {
    if (!loaded || (!dirty && !force)) return;
    setStatus("saving");
    emitSaved("saving", t("common.saving"));
    try {
      await setCredential(account, v);
      setDirty(false);
      showTemporaryStatus("saved");
    } catch (error) {
      console.error("[settings] failed to save credential", account, error);
      showTemporaryStatus("saveError");
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setValue(v);
    if (!loaded) return;
    setDirty(true);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => save(v, true), 300);
  };

  const onBlur = () => {
    if (!loaded || !dirty) return;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    save(value, true);
  };

  const fillDefault = async () => {
    if (!loaded || !defaultValue) return;
    setValue(defaultValue);
    setDirty(true);
    await save(defaultValue, true);
  };

  const onCopy = async () => {
    if (!value || !loaded) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(value);
      showTemporaryStatus("copied");
    } catch (error) {
      console.error("[settings] failed to copy credential", account, error);
      showTemporaryStatus("copyError");
    }
  };

  const inputType = mask && !revealed ? "password" : "text";
  const disabled = !loaded;
  const showInsecureAsrEndpointWarning = account === "asr.endpoint" && value.trim().toLowerCase().startsWith("http://");

  return (
    <SettingRow label={label}>
      <div className="flex flex-col gap-1.5 w-full max-w-[420px]">
        <div className="flex gap-1.5 items-center w-full">
          <input
            type={inputType}
            value={value}
            placeholder={loaded ? placeholder : t("common.loading")}
            onChange={handleChange}
            onBlur={onBlur}
            disabled={disabled}
            className={`${STYLES.aiInput} ${mono ? "font-mono" : ""}`}
          />
          {defaultValue && !value && loaded && (
            <button
              onClick={fillDefault}
              title={t("settings.providers.fillDefault")}
              className={ICON_BTN_CLASS}
              disabled={!loaded}
            >
              <Icon name="check" size={13} />
            </button>
          )}
          {trailing}
          {mask && (
            <button
              onClick={() => setRevealed((r) => !r)}
              title={revealed ? t("common.hide") : t("common.show")}
              className={ICON_BTN_CLASS}
              disabled={disabled}
            >
              <Icon name="eye" size={14} />
            </button>
          )}
          <button
            onClick={onCopy}
            title={t("common.copy")}
            className="inline-flex items-center justify-center w-8 h-8 border border-border/40 rounded-sm bg-surface-variant text-foreground-variant shrink-0 transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat"
            disabled={!value || disabled}
          >
            <Icon name="copy" size={14} />
          </button>
          {/* readError is a persistent error where the field cannot be read — leave the indicator in place to
              inform the user the field is unavailable;
              other transient states (saving / saved / saveError / copied / copyError) all go via
              emitSaved to the unified top-right toast, no longer taking up inline space. */}
          {status === "readError" && (
            <span className="text-[11px] text-destructive whitespace-nowrap">{t("settings.providers.readFailed")}</span>
          )}
        </div>
        {showInsecureAsrEndpointWarning && (
          <span className="text-[11px] text-destructive leading-snug">
            {t("settings.providers.endpointMustUseHttps")}
          </span>
        )}
      </div>
    </SettingRow>
  );
}
