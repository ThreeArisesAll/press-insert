import { open as openShell } from "@tauri-apps/plugin-shell";

export async function openExternalUrl(url: string): Promise<void> {
  await openShell(url);
}

/** @deprecated Purchase is no longer handled in-app */
export async function openPurchasePage(): Promise<void> {
  // no-op: purchase is handled externally
}
