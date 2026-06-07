/**
 * Window API
 */

import { invoke } from "@tauri-apps/api/core";

export async function showMainWindow(): Promise<void> {
  return invoke<void>("show_main_window");
}

export async function hideMainWindow(): Promise<void> {
  return invoke<void>("hide_main_window");
}

export async function toggleAlwaysOnTop(): Promise<boolean> {
  return invoke<boolean>("toggle_always_on_top");
}

export async function setWindowBehavior(mode: "normal" | "minimize" | "always-on-top"): Promise<void> {
  return invoke<void>("set_window_behavior", { input: { mode } });
}
