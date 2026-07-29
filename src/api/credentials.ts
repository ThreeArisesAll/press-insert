import { invokeOrMock } from "./_invoke";
import type { CredentialsStatus } from "../lib/types";
import { mockCredentialsStatus } from "./_mocks";

export function getCredentials(): Promise<CredentialsStatus> {
  return invokeOrMock("get_credentials", undefined, () => mockCredentialsStatus);
}

export function setCredential(account: string, value: string, provider: string): Promise<void> {
  return invokeOrMock("set_credential", { account, value, provider }, () => undefined);
}

export function readCredential(account: string, provider: string): Promise<string | null> {
  return invokeOrMock<string | null>("read_credential", { account, provider }, () => null);
}
