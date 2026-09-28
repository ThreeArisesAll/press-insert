//! Centralized event name constants for Tauri IPC events.
//!
//! Backend `emit()` sites reference these constants; the frontend mirror is
//! `src/constants/tauriEvents.ts`, hand-synced (no codegen — fine at this
//! scale).

// ── Clipboard ────────────────────────────────────────────────────────
/// Emitted when new clipboard content is saved to the database.
/// Source: `clipboard/persistence.rs`
pub const CLIPBOARD_NEW: &str = "clipboard://new";

/// Emitted when clipboard image data was too large to process and was skipped.
/// Payload: error message string.
/// Source: `clipboard/manager/{macos.rs, windows.rs}`
pub const CLIPBOARD_IMAGE_SKIPPED: &str = "clipboard://image-skipped";

/// Emitted when an insert cleanup cannot safely restore the original
/// clipboard, including cancellation paths where no command result remains.
/// Payload: error message string.
/// Source: `shortcut/clipboard_ops.rs`
pub const CLIPBOARD_RESTORE_FAILED: &str = "clipboard://restore-failed";

// ── Window ───────────────────────────────────────────────────────────
/// Emitted when the window behavior mode changes (tray menu, settings).
/// Source: `window/behavior.rs`
pub const WINDOW_BEHAVIOR_CHANGED: &str = "window-behavior-changed";

// ── Shortcut / Trackpad ──────────────────────────────────────────────
/// Emitted when the Insert key or Ctrl+Alt+I is pressed, or when a
/// Cmd+scroll trackpad gesture is detected.
/// Sources: `shortcut/commands.rs`, `trackpad_gesture.rs`
pub const INSERT_KEY_PRESSED: &str = "insert_key_pressed";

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
/// A pending direct-insert template request reached its deadline. The payload
/// carries its request ID so the frontend does not close a newer dialog.
/// Source: `pi_trigger/template.rs`
pub const PI_TEMPLATE_REQUEST_EXPIRED: &str = "pi://template_request_expired";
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

// ── Settings / State ─────────────────────────────────────────────────
/// User preferences changed (settings save, tray menu, style pack).
/// Sources: `commands/settings.rs`, `commands/style_packs.rs`, `lib.rs`
pub const PREFS_CHANGED: &str = "prefs:changed";
/// Credentials were added or removed.
/// Source: `commands/credentials.rs`
pub const CREDENTIALS_CHANGED: &str = "credentials:changed";
/// System microphone device list changed.
/// Source: `lib.rs`
pub const MICROPHONE_DEVICES_CHANGED: &str = "microphone:devices-changed";
/// Live microphone input level for the settings preview meter.
/// Source: `commands/misc.rs`
pub const MICROPHONE_LEVEL: &str = "microphone:level";
/// Requests the main WebView to play the recording-start cue before system
/// output is muted and microphone capture begins.
/// Source: `coordinator/resources.rs`
pub const RECORDING_AUDIO_CUE_REQUESTED: &str = "recording://audio-cue-requested";
/// Vocabulary hotword hit count updated after a dictation session.
/// Source: `coordinator/dictation_end.rs`
pub const VOCAB_UPDATED: &str = "vocab:updated";
