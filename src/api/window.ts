/**
 * Window API
 */

import { invoke } from "@tauri-apps/api/core";

export async function setWindowBehavior(mode: "normal" | "minimize" | "always-on-top"): Promise<void> {
  return invoke<void>("set_window_behavior", { input: { mode } });
}
