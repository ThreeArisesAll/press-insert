/**
 * Tauri event name constants — single source of truth.
 *
 * Every constant MUST match the corresponding backend event name
 * defined in src-tauri/src/events.rs.
 *
 * All frontend `listen()` and `emit()` calls MUST use these constants
 * instead of inline string literals.
 */

// ── Clipboard (clipboard/persistence.rs) ──────────────────────────
export const EVENT_CLIPBOARD_NEW = "clipboard://new";

// ── Window (window/behavior.rs) ───────────────────────────────────
export const EVENT_WINDOW_BEHAVIOR_CHANGED = "window-behavior-changed";

// ── Shortcut / Trackpad (shortcut/commands.rs, trackpad_gesture.rs)
export const EVENT_INSERT_KEY_PRESSED = "insert_key_pressed";

// ── Performance (performance.rs) ──────────────────────────────────
export const EVENT_PERFORMANCE_INSERT_TIMING = "performance://insert-timing";

// ── Data Transfer (data_exchange/events.rs) ───────────────────────
export const EVENT_DATA_TRANSFER_PROGRESS = "data-transfer://progress";
export const EVENT_DATA_TRANSFER_COMPLETED = "data-transfer://completed";
export const EVENT_DATA_TRANSFER_FAILED = "data-transfer://failed";

// ── PI Trigger (pi_trigger/mod.rs, pi_trigger/template.rs) ───────
export const EVENT_PI_LOOKUP_FAILED = "pi://lookup_failed";
export const EVENT_PI_TEMPLATE_VALUES_REQUESTED = "pi://template_values_requested";
export const EVENT_PI_INSERT_SUCCESS = "pi://insert_success";
export const EVENT_PI_DIRECT_INSERT_CLEARED = "pi://direct_insert_cleared";

// ── AI Engine (ai_engine/mod.rs) ──────────────────────────────────
export const EVENT_AI_STREAM = "ai://stream";
export const EVENT_AI_COMPLETED = "ai://completed";
export const EVENT_AI_FAILED = "ai://failed";
