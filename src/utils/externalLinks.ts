import { open as openShell } from "@tauri-apps/plugin-shell";
import { isTauriEnvironment } from "./tauriEnvironment";

export const PURCHASE_URL = "https://press-insert.threeaa.com/purchase";

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriEnvironment()) {
    await openShell(url);
    return;
  }

  window.open(url, "_blank", "noopener,noreferrer");
}

export async function openPurchasePage(): Promise<void> {
  return openExternalUrl(PURCHASE_URL);
}
