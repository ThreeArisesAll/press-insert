import { open as openShell } from "@tauri-apps/plugin-shell";
import { isTauriEnvironment } from "./tauriEnvironment";

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriEnvironment()) {
    await openShell(url);
    return;
  }

  window.open(url, "_blank", "noopener,noreferrer");
}

/** @deprecated Purchase is no longer handled in-app */
export async function openPurchasePage(): Promise<void> {
  // no-op: purchase is handled externally
}
