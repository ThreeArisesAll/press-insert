//! Centralized setting key constants.
//!
//! Every key used with `get_setting` / `set_setting` is defined here so that
//! the frontend and backend share a single source of truth.

pub const WINDOW_BEHAVIOR: &str = "window_behavior";
pub const WINDOW_GEOMETRY: &str = "window_geometry";
pub const PASTE_HOTKEY_MODE: &str = "pi_paste_hotkey_mode";
pub const AUTO_APPEND_COMBO_SPACE: &str = "pi_auto_append_combo_space";
pub const AI_ENGINE_CONFIG_V1: &str = "pi_ai_engine_config_v1";
pub const CONTENT_ITEM_TOOLTIP_ENABLED: &str = "pi_content_item_tooltip_enabled";
