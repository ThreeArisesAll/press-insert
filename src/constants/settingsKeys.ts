/**
 * Setting key constants — single source of truth for keys used with
 * the `get_setting` / `set_setting` Tauri commands.
 *
 * Every constant MUST match the key stored on the Rust backend side.
 * CI script `scripts/verify-setting-keys.mjs` enforces consistency.
 */

export const SETTING_KEY_WINDOW_BEHAVIOR = "window_behavior";
export const SETTING_KEY_WINDOW_GEOMETRY = "window_geometry";
export const SETTING_KEY_PASTE_HOTKEY_MODE = "pi_paste_hotkey_mode";
export const SETTING_KEY_AUTO_APPEND_COMBO_SPACE = "pi_auto_append_combo_space";
export const SETTING_KEY_AI_ENGINE_CONFIG_V1 = "pi_ai_engine_config_v1";
export const SETTING_KEY_CONTENT_ITEM_TOOLTIP = "pi_content_item_tooltip_enabled";
