/**
 * Window API
 */

import { invoke } from "@tauri-apps/api/core";

export async function setWindowBehavior(mode: "normal" | "minimize" | "always-on-top"): Promise<void> {
  return invoke<void>("set_window_behavior", { input: { mode } });
}

export async function getWindowBehavior(): Promise<string> {
  return invoke<string>("get_window_behavior");
}
