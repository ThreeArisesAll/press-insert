import { useState } from "react";
import { useTranslation } from "react-i18next";
import { listProviderModels, setCredential, validateProviderCredentials } from "../../../../api";
import { errorMessage } from "../../../../utils/errors";
import { Select } from "../../ui/Select";
import { STYLES } from "../constants";
import { SettingRow } from "./shared";

type ProviderToolStatus = "idle" | "loading" | "success" | "empty" | "error";

const EXACT_ERROR_KEYS: Record<string, string> = {
  endpointMustUseHttps: "settings.providers.endpointMustUseHttps",
  endpointInvalid: "settings.providers.endpointInvalid",
  providerResponseTooLarge: "settings.providers.responseTooLarge",
  asrInvalidJson: "settings.providers.asrInvalidJson",
  asrMissingTextField: "settings.providers.asrMissingTextField",
  providerNetworkError: "common.networkError",
  providerRequestTimeout: "settings.providers.requestTimeout",
};

function providerErrorMessage(error: unknown, t: ReturnType<typeof useTranslation>["t"]): string {
  const message = errorMessage(error);
  const exact = EXACT_ERROR_KEYS[message];
  if (exact) return t(exact);
  if (message.startsWith("providerHttpStatus:")) {
    return t("settings.providers.providerHttpStatus", { status: message.split(":")[1] || "?" });
  }
  if (message.includes("API Key")) return t("settings.providers.apiKeyMissing");
  if (message.includes("Endpoint")) return t("settings.providers.endpointMissing");
  if (message.toLowerCase().includes("timeout")) return t("settings.providers.requestTimeout");
  return t("common.operationFailed");
}

export function ProviderTools({
  kind,
  provider,
  modelAccount,
  onModelSelected,
  contentClassName = "justify-end",
}: {
  kind: "llm" | "asr";
  provider: string;
  modelAccount: string;
  onModelSelected: () => void;
  contentClassName?: string;
}) {
  const { t } = useTranslation();
  const [models, setModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [status, setStatus] = useState<ProviderToolStatus>("idle");
  const [message, setMessage] = useState("");
  const isLoading = status === "loading";

  const setResult = (next: ProviderToolStatus, nextMessage: string) => {
    setStatus(next);
    setMessage(nextMessage);
  };

  const validate = async () => {
    setModels([]);
    setSelectedModel("");
    setResult("loading", t("settings.providers.validating"));
    try {
      await validateProviderCredentials(kind);
      setResult("success", t("settings.providers.validateSuccess"));
    } catch (error) {
      const message = errorMessage(error);
      if (message === (kind === "llm" ? "llmModelMissing" : "asrModelMissing")) {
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
      const models = await listProviderModels(kind);
      setModels(models);
      if (models.length === 0) {
        setResult("empty", t("settings.providers.modelsEmpty"));
      } else {
        setSelectedModel("");
        setResult("success", t("settings.providers.modelsLoaded", { count: models.length }));
      }
    } catch (error) {
      setModels([]);
      setResult("error", providerErrorMessage(error, t));
    }
  };

  const applyModel = async (model: string) => {
    setResult("loading", t("common.saving"));
    try {
      await setCredential(modelAccount, model, provider);
      setSelectedModel(model);
      onModelSelected();
      setResult("success", t("settings.providers.modelSaved", { model }));
    } catch (error) {
      setResult("error", providerErrorMessage(error, t));
    }
  };

  return (
    <SettingRow label={t("settings.providers.toolsLabel")} contentClassName={contentClassName}>
      <div className="flex flex-col gap-2 w-full">
        <div className="flex gap-2 items-center justify-end flex-wrap">
          <button onClick={validate} className={STYLES.aiInlineButton} disabled={isLoading}>
            {t("settings.providers.validate")}
          </button>
          <button onClick={loadModels} className={STYLES.aiInlineButton} disabled={isLoading}>
            {t("settings.providers.fetchModels")}
          </button>
          {models.length > 0 && (
            <Select
              value={selectedModel}
              onChange={applyModel}
              disabled={isLoading}
              options={models.map((model) => ({ value: model, label: model }))}
              placeholder={t("settings.providers.selectModel")}
              triggerClassName={`${STYLES.aiSelect} max-w-[224px]`}
            />
          )}
        </div>
        {message && (
          <span className={`text-xs ${status === "error" ? "text-destructive" : "text-foreground-variant"}`}>
            {message}
          </span>
        )}
      </div>
    </SettingRow>
  );
}
