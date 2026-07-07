//! Centralized event name constants for Tauri IPC events.
//!
//! Every backend `emit()` call must reference a constant from this module
//! instead of using inline string literals. This ensures the frontend
//! `TauriEvent` type union and backend emit sites stay in sync.

// ── Clipboard ────────────────────────────────────────────────────────
/// Emitted when new clipboard content is saved to the database.
/// Source: `clipboard/persistence.rs`
pub const CLIPBOARD_NEW: &str = "clipboard://new";

// ── Window ───────────────────────────────────────────────────────────
/// Emitted when the window behavior mode changes (tray menu, settings).
/// Source: `window/behavior.rs`
pub const WINDOW_BEHAVIOR_CHANGED: &str = "window-behavior-changed";

// ── Shortcut / Trackpad ──────────────────────────────────────────────
/// Emitted when the Insert key or Ctrl+Alt+I is pressed, or when a
/// Cmd+scroll trackpad gesture is detected.
/// Sources: `shortcut/commands.rs`, `trackpad_gesture.rs`
pub const INSERT_KEY_PRESSED: &str = "insert_key_pressed";

// ── Performance ──────────────────────────────────────────────────────
/// Emitted with structured stage timing after every insert operation.
/// Source: `performance.rs`
pub const PERFORMANCE_INSERT_TIMING: &str = "performance://insert-timing";

// ── Data Transfer ────────────────────────────────────────────────────
/// Import/export progress updates.
/// Source: `data_exchange/events.rs`
pub const DATA_TRANSFER_PROGRESS: &str = "data-transfer://progress";
/// Import/export completed.
pub const DATA_TRANSFER_COMPLETED: &str = "data-transfer://completed";
/// Import/export failed.
pub const DATA_TRANSFER_FAILED: &str = "data-transfer://failed";

// ── PI Trigger ───────────────────────────────────────────────────────
/// Direct-insert lookup could not resolve a trigger.
/// Source: `pi_trigger/mod.rs`
pub const PI_LOOKUP_FAILED: &str = "pi://lookup_failed";
/// Frontend is requested to supply template variable values.
/// Source: `pi_trigger/template.rs`
pub const PI_TEMPLATE_VALUES_REQUESTED: &str = "pi://template_values_requested";
/// Direct insert completed successfully.
/// Source: `pi_trigger/mod.rs`
pub const PI_INSERT_SUCCESS: &str = "pi://insert_success";
/// Direct insert trigger prefix (`*-/--/=-ID`) was cleared from the user's input
/// field via backspace. Fires for the "silent clear" failure cases
/// (Content ID not found, template cancel) where [`PI_LOOKUP_FAILED`] is
/// suppressed; the frontend uses it to play a cancel sound without a
/// notification popup.
/// Source: `pi_trigger/insert/mod.rs`
pub const PI_DIRECT_INSERT_CLEARED: &str = "pi://direct_insert_cleared";
/// The trigger worker thread has exited because the channel sender was
/// dropped (e.g. listener panic destroyed the `PiTriggerRuntime`). Direct
/// Insert is now permanently disabled until the app is restarted. The
/// frontend should surface a user-facing notification advising a restart.
/// Source: `pi_trigger/mod.rs`
pub const PI_LISTENER_DIED: &str = "pi://listener_died";

// ── AI Engine ────────────────────────────────────────────────────────
/// Streaming AI response chunk.
/// Source: `ai_engine/mod.rs`
pub const AI_STREAM: &str = "ai://stream";
/// AI operation completed.
pub const AI_COMPLETED: &str = "ai://completed";
/// AI operation failed.
pub const AI_FAILED: &str = "ai://failed";
