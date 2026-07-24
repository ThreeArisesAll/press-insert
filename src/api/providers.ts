import { invokeOrMock } from "./_invoke";

export function validateProviderCredentials(kind: "llm" | "asr"): Promise<void> {
  return invokeOrMock("validate_provider_credentials", { kind }, () => {});
}

export function listProviderModels(kind: "llm" | "asr"): Promise<string[]> {
  return invokeOrMock("list_provider_models", { kind }, () =>
    kind === "llm" ? ["gpt-4o", "deepseek-v4-flash", "deepseek-v4-pro"] : ["whisper-1"],
  );
}
