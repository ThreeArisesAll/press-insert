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
export const EVENT_PI_LISTENER_DIED = "pi://listener_died";

/**
 * Frontend-only event (no backend counterpart). Dispatched on `window` when
 * the direct-insert template bridge detects that IPC is unavailable — i.e.
 * both the success-path resolve call AND the error-report fallback failed.
 *
 * Per ADR-0004, this is a new termination event (not a timer-based cleanup):
 * it signals that a pending job is orphaned on the backend and the user
 * likely needs to restart the app to recover. Listeners (e.g. a recovery
 * toast) can subscribe to surface this to the user.
 */
export const EVENT_PI_DIRECT_INSERT_BRIDGE_DISCONNECTED = "pi://direct_insert_bridge_disconnected";

export interface DirectInsertBridgeDisconnectedDetail {
  requestId: string;
  lastError: string;
}

// ── AI Engine (ai_engine/mod.rs) ──────────────────────────────────
export const EVENT_AI_STREAM = "ai://stream";
export const EVENT_AI_COMPLETED = "ai://completed";
export const EVENT_AI_FAILED = "ai://failed";
