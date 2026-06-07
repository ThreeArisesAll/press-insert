/**
 * Clipboard API
 */

import { invoke } from "@tauri-apps/api/core";

export async function getClipboardText(): Promise<string> {
  return invoke<string>("get_clipboard_text");
}

export async function setClipboardText(text: string): Promise<void> {
  return invoke<void>("set_clipboard_text", { text });
}

export async function getClipboardImage(): Promise<string | null> {
  return invoke<string | null>("get_clipboard_image");
}

export async function startClipboardMonitoring(): Promise<void> {
  return invoke<void>("start_clipboard_monitoring");
}

export async function stopClipboardMonitoring(): Promise<void> {
  return invoke<void>("stop_clipboard_monitoring");
}

export async function isClipboardMonitoringEnabled(): Promise<boolean> {
  return invoke<boolean>("is_clipboard_monitoring_enabled");
}

export async function getClipboardMaxItems(): Promise<number> {
  return invoke<number>("get_clipboard_max_items");
}
