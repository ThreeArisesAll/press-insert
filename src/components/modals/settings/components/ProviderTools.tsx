import { useState } from "react";
import { useTranslation } from "react-i18next";
import { listProviderModels, setCredential, validateProviderCredentials } from "../../../../lib/ipc";
import Select from "../../../ui/Select";
import { STYLES } from "../constants";
import { SettingRow } from "./shared";

type ProviderToolStatus = "idle" | "loading" | "success" | "empty" | "error";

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

export function ProviderTools({
  kind,
  modelAccount,
  onModelSelected,
  contentClassName,
}: {
  kind: "llm" | "asr";
  modelAccount: string;
  onModelSelected: () => void;
  contentClassName?: string;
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
    <SettingRow label={t("settings.providers.toolsLabel")} contentClassName={contentClassName}>
      <div className="flex flex-col gap-2 w-full max-w-[420px]">
        <div className="flex gap-1.5 items-center justify-end flex-wrap">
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
            className={`text-xs leading-snug ${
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
