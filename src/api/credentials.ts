import { invokeOrMock } from "./_invoke";
import type { CredentialsStatus } from "../lib/types";
import { mockCredentialsStatus } from "./_mocks";

export function getCredentials(): Promise<CredentialsStatus> {
  return invokeOrMock("get_credentials", undefined, () => mockCredentialsStatus);
}

export function setCredential(account: string, value: string): Promise<void> {
  return invokeOrMock("set_credential", { account, value }, () => undefined);
}

export function setActiveAsrProvider(provider: string): Promise<void> {
  return invokeOrMock("set_active_asr_provider", { provider }, () => undefined);
}

export function setActiveLlmProvider(provider: string): Promise<void> {
  return invokeOrMock("set_active_llm_provider", { provider }, () => undefined);
}

export function readCredential(account: string): Promise<string | null> {
  return invokeOrMock<string | null>("read_credential", { account }, () => null);
}
