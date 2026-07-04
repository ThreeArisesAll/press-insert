//! Insert flow coordinator — explicit state machine for the end-to-end
//! insert pipeline.
//!
//! `coordinator/` pattern, this module consolidates
//! the insert session state, phase tracking, and flow orchestration into
//! a single Coordinator struct.
//!
//! ## State transitions
//!
//! ```text
//! Idle → PreparingClipboard → [WaitingClipboardReady] → PreparingFocus
//!      → Inserting → Restoring → Idle
//!
//! Any phase → Cancelled → Idle
//! Any phase → Error → Idle
//! ```
//!
//! `WaitingClipboardReady` is **optional**: the main-window insert flow
//! emits it (clipboard write → poll → focus prepare), but the direct-insert
//! sync path and Phase 2 path skip it because `execute_insert_sequence`
//! handles clipboard write and readiness polling internally. Frontend code
//! that consumes `insert_coordinator:phase_changed` events must not assume
//! `WaitingClipboardReady` will always be emitted between `PreparingClipboard`
//! and `PreparingFocus`.
//!
//! ## Architecture
//!
//! `InsertCoordinator` holds all mutable state previously scattered across
//! `ShortcutGlobalState`'s individual Mutex fields. It provides:
//! - Explicit [`InsertPhase`] tracking with Tauri event emission
//! - Unified session management (replaces `insert_session.rs` functions)
//! - Phase-aware error recovery
//!
//! `ShortcutGlobalState` is now a thin newtype wrapper around `InsertCoordinator`,
//! providing backward compatibility with Tauri's `State<>` injection.

#[cfg(test)]
mod tests;

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::Emitter;

use crate::insert_session::{
    build_insert_session, clear_insert_session, derive_focus_target,
    ensure_insert_session_available, ForegroundWindowInfo, InsertSession, InsertSessionOwner,
    InsertTargetIdentity,
};
use crate::shortcut::clipboard_ops::{
    copy_insert_part_to_clipboard_with_mode, wait_for_insert_part_clipboard_ready,
    ClipboardMonitoringPauseGuard,
};
use crate::shortcut::foreground::is_foreground_terminal_app;
use crate::shortcut::foreground::previous_window_snapshot;
use crate::shortcut::insert_flow::{
    begin_main_window_insert_guard, log_stage_timing, prepare_main_window_insert,
};
use crate::shortcut::paste::simulate_paste_internal;
use crate::shortcut::types::{
    build_insert_success_result, build_manual_paste_result, get_insert_flow_thresholds,
    prepare_insert_part_from_content, should_skip_file_prepare_error,
    should_skip_insert_part_copy_error, CopyPasteResult, FocusPreparationOptions, InsertFlowKind,
    PasteHotkeyMode,
};
use crate::ErrorContext;
use tauri::AppHandle;

/// Insert flow phase — explicit state machine for tracking where in the
/// insert pipeline we currently are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InsertPhase {
    /// No insert in progress.
    Idle,
    /// Writing content to the system clipboard.
    PreparingClipboard,
    /// Polling until clipboard content is confirmed ready.
    WaitingClipboardReady,
    /// Hiding main window and restoring focus to target app.
    PreparingFocus,
    /// Simulating paste keystroke(s).
    Inserting,
    /// Restoring window state and clipboard monitoring.
    Restoring,
    /// Insert was cancelled by user or system.
    Cancelled,
    /// An error occurred during insert.
    Error,
}

/// Payload emitted with `insert_coordinator:phase_changed` events.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InsertPhaseEvent {
    pub(crate) phase: InsertPhase,
    pub(crate) owner: Option<InsertSessionOwner>,
    pub(crate) elapsed_ms: u64,
    pub(crate) detail: Option<String>,
}

/// Insert flow coordinator — the central state holder for the entire
/// insert pipeline.
///
/// Holds all mutable state that was previously in `ShortcutGlobalState`'s
/// individual Mutex fields. Provides phase tracking, session management,
/// and event emission.
pub struct InsertCoordinator {
    /// Current pipeline phase.
    phase: Mutex<InsertPhase>,
    /// Active insert session (if any).
    pub(crate) active_insert_session: Mutex<Option<InsertSession>>,
    /// Previously focused window (paste target).
    pub(crate) previous_window: Mutex<Option<ForegroundWindowInfo>>,
    /// Whether the main window is currently visible.
    pub(crate) is_window_visible: Mutex<bool>,
    /// Timestamp when the current phase began (epoch millis).
    phase_started_at: Mutex<u64>,
    /// AppHandle for emitting Tauri events (set once during app init).
    app_handle: Mutex<Option<tauri::AppHandle>>,
}

impl Default for InsertCoordinator {
    fn default() -> Self {
        Self::new()
    }
}

impl InsertCoordinator {
    pub fn new() -> Self {
        Self {
            phase: Mutex::new(InsertPhase::Idle),
            active_insert_session: Mutex::new(None),
            previous_window: Mutex::new(None),
            is_window_visible: Mutex::new(false),
            phase_started_at: Mutex::new(0),
            app_handle: Mutex::new(None),
        }
    }

    // ── Phase management ──────────────────────────────────────────────

    /// Set the AppHandle for event emission. Call once during app initialization.
    pub fn set_app_handle(&self, handle: tauri::AppHandle) {
        *self.app_handle.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
    }

    /// Get the current insert phase.
    pub fn current_phase(&self) -> InsertPhase {
        *self.phase.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Transition to a new phase, recording the timestamp and emitting
    /// a Tauri event if an AppHandle is available.
    fn set_phase(&self, new_phase: InsertPhase, detail: Option<String>) {
        let mut phase = self.phase.lock().unwrap_or_else(|e| e.into_inner());
        let old_phase = *phase;
        if old_phase == new_phase {
            return;
        }

        // Validate transition legality in debug builds.  In release builds
        // the check is compiled out — an invalid transition is logged but
        // not fatal, so production users are not impacted by a programming
        // error.
        debug_assert!(
            Self::is_valid_transition(old_phase, new_phase),
            "Invalid insert phase transition: {:?} → {:?}",
            old_phase,
            new_phase
        );
        if !Self::is_valid_transition(old_phase, new_phase) {
            tracing::warn!(
                from = ?old_phase,
                to = ?new_phase,
                "Invalid insert phase transition (allowed in release)"
            );
        }

        *phase = new_phase;

        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let old_started = *self
            .phase_started_at
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let elapsed = now_ms.saturating_sub(old_started);
        *self
            .phase_started_at
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = now_ms;

        let owner = self
            .active_insert_session
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|s| s.owner);

        tracing::debug!(
            from = ?old_phase,
            to = ?new_phase,
            elapsed_ms = elapsed,
            owner = ?owner,
            detail = ?detail,
            "Insert phase transition"
        );

        // Emit phase change event to frontend listeners
        if let Some(handle) = self
            .app_handle
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
        {
            let event = InsertPhaseEvent {
                phase: new_phase,
                owner,
                elapsed_ms: elapsed,
                detail,
            };
            if let Err(e) = handle.emit("insert_coordinator:phase_changed", &event) {
                tracing::warn!(error = %e, "Failed to emit phase change event");
            }
        }
    }

    /// Check whether a phase transition is legal according to the state
    /// machine specification.
    ///
    /// Legal transitions:
    /// - Forward (full path): Idle → PreparingClipboard →
    ///   WaitingClipboardReady → PreparingFocus → Inserting → Restoring → Idle
    /// - Forward (direct-insert shortcut): Idle → PreparingClipboard →
    ///   PreparingFocus → Inserting → Restoring → Idle (skips
    ///   WaitingClipboardReady because `execute_insert_sequence` handles
    ///   clipboard readiness internally)
    /// - Recovery: any phase → Cancelled → Idle
    /// - Error: any phase → Error → Idle
    /// - Early exit: PreparingClipboard → Idle (skip-path when file prep or
    ///   clipboard copy is skipped, e.g. `should_skip_file_prepare_error`)
    /// - Direct shortcuts: Idle/Restoring → PreparingClipboard (new insert)
    ///
    /// In debug builds, an assertion catches illegal transitions.  In
    /// release builds, illegal transitions are logged but permitted to
    /// avoid breaking production.
    fn is_valid_transition(from: InsertPhase, to: InsertPhase) -> bool {
        use InsertPhase::*;
        match (from, to) {
            // Forward pipeline
            (Idle, PreparingClipboard) => true,
            (PreparingClipboard, WaitingClipboardReady) => true,
            (PreparingClipboard, PreparingFocus) => true, // direct-insert sync path skips wait
            (WaitingClipboardReady, PreparingFocus) => true,
            (PreparingFocus, Inserting) => true,
            (Inserting, Restoring) => true,
            (Restoring, Idle) => true,
            // Recovery / error (any phase → Cancelled/Error → Idle)
            (_, Cancelled) => true,
            (Cancelled, Idle) => true,
            (_, Error) => true,
            (Error, Idle) => true,
            // Early-exit success paths (e.g. `should_skip_file_prepare_error`)
            // skip the rest of the pipeline and reset directly from clipboard
            // prep. Panic/error recovery routes through Cancelled/Error instead.
            (PreparingClipboard, Idle) => true,
            // Allow re-entering PreparingClipboard from Restoring (combo path)
            (Restoring, PreparingClipboard) => true,
            _ => false,
        }
    }

    /// Transition to Idle, resetting all phase state.
    pub fn reset_to_idle(&self) {
        self.set_phase(InsertPhase::Idle, None);
    }

    /// Transition to Cancelled, then immediately to Idle.
    pub fn cancel(&self) {
        self.set_phase(InsertPhase::Cancelled, None);
        self.set_phase(InsertPhase::Idle, None);
    }

    /// Transition to Error with a detail message, then to Idle.
    pub fn error(&self, detail: &str) {
        self.set_phase(InsertPhase::Error, Some(detail.to_string()));
        self.set_phase(InsertPhase::Idle, None);
    }

    // ── Phase transition helpers (called by insert flow stages) ───────

    pub fn begin_clipboard_prepare(&self) {
        self.set_phase(InsertPhase::PreparingClipboard, None);
    }

    pub fn begin_clipboard_wait(&self) {
        self.set_phase(InsertPhase::WaitingClipboardReady, None);
    }

    pub fn begin_focus_prepare(&self) {
        self.set_phase(InsertPhase::PreparingFocus, None);
    }

    pub fn begin_inserting(&self) {
        self.set_phase(InsertPhase::Inserting, None);
    }

    pub fn begin_restoring(&self) {
        self.set_phase(InsertPhase::Restoring, None);
    }

    // ── Session management (delegates to insert_session functions) ────
    // These methods are part of the planned migration API (see refactor plan Steps 4+).
    // They will be used as callers transition from standalone functions to coordinator methods.

    /// Ensure no conflicting insert session is active.
    #[allow(dead_code)]
    pub(crate) fn ensure_session_available(&self, owner: InsertSessionOwner) -> Result<(), String> {
        ensure_insert_session_available(self, owner)
    }

    /// Begin a new insert session.
    #[allow(dead_code)]
    pub(crate) fn begin_session(
        &self,
        owner: InsertSessionOwner,
        target: Option<InsertTargetIdentity>,
    ) -> Result<(), String> {
        let mut guard = self.lock_active_session()?;
        *guard = Some(build_insert_session(owner, target));
        Ok(())
    }

    /// Clear the insert session for the given owner.
    pub(crate) fn clear_session(&self, owner: InsertSessionOwner) -> Result<(), String> {
        clear_insert_session(self, owner)
    }

    /// Get the current active session (if any).
    #[allow(dead_code)]
    pub(crate) fn active_session(&self) -> Result<Option<InsertSession>, String> {
        let guard = self.lock_active_session()?;
        Ok(guard.clone())
    }

    #[allow(dead_code)]
    fn lock_active_session(
        &self,
    ) -> Result<std::sync::MutexGuard<'_, Option<InsertSession>>, String> {
        self.active_insert_session
            .lock()
            .context("Failed to lock insert session")
    }

    // ── Window visibility ─────────────────────────────────────────────

    pub fn set_window_visible(&self, visible: bool) -> Result<(), String> {
        *self
            .is_window_visible
            .lock()
            .context("Failed to lock is_window_visible")? = visible;
        Ok(())
    }

    pub fn is_window_visible(&self) -> bool {
        *self
            .is_window_visible
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    // ── Previous window ───────────────────────────────────────────────

    pub fn set_previous_window(&self, window: Option<ForegroundWindowInfo>) {
        *self
            .previous_window
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = window;
    }

    pub fn previous_window_snapshot(&self) -> Option<ForegroundWindowInfo> {
        self.previous_window
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    // ── Combined operations (convenience wrappers) ────────────────────

    /// End the main window input flow: mark window invisible + clear session.
    pub fn end_main_window_input_flow(&self) -> Result<(), String> {
        self.set_window_visible(false)?;
        self.clear_session(InsertSessionOwner::MainWindow)
    }

    /// Prepare a Direct Insert session.
    ///
    /// Returns a conflict error if a Main Window session is active, mirroring
    /// the symmetric session-lock behaviour in [`InsertSessionGuard::new`].
    #[allow(dead_code)]
    pub(crate) fn prepare_direct_insert_session(
        &self,
        target: Option<InsertTargetIdentity>,
    ) -> Result<(), String> {
        self.ensure_session_available(InsertSessionOwner::DirectInsert)?;
        self.begin_session(InsertSessionOwner::DirectInsert, target)
    }

    /// Check if the previous window has a strong target identity.
    pub fn previous_window_has_strong_target(&self) -> bool {
        let guard = self
            .previous_window
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard
            .as_ref()
            .and_then(derive_focus_target)
            .map(|t| t.is_strong())
            .unwrap_or(false)
    }

    // ── Insert flow orchestration ─────────────────────────────────────

    /// Execute the full single-content insert pipeline.
    ///
    /// Orchestrates: session check → clipboard write → clipboard wait →
    /// focus prepare → paste simulation → window restore.
    ///
    /// `state` is needed because existing `insert_flow` / `foreground` functions
    /// take `&ShortcutGlobalState`. The coordinator accesses its own fields
    /// through `state` (Deref).
    pub(crate) async fn execute_single_insert(
        &self,
        app_handle: &AppHandle,
        state: &ShortcutGlobalState,
        content_id: i64,
        template_values: Option<std::collections::HashMap<String, String>>,
    ) -> Result<CopyPasteResult, String> {
        self.begin_clipboard_prepare();

        // Delegate to inner function.  If the inner returns `Err`, the
        // coordinator phase is restored to `Idle` via `self.error()` so the
        // state machine never gets stuck in a transient phase.
        match self
            .execute_single_insert_inner(app_handle, state, content_id, template_values)
            .await
        {
            Ok(result) => Ok(result),
            Err(e) => {
                self.error(&e);
                Err(e)
            }
        }
    }

    async fn execute_single_insert_inner(
        &self,
        app_handle: &AppHandle,
        state: &ShortcutGlobalState,
        content_id: i64,
        template_values: Option<std::collections::HashMap<String, String>>,
    ) -> Result<CopyPasteResult, String> {
        self.ensure_session_available(InsertSessionOwner::MainWindow)?;

        let op_started_at = std::time::Instant::now();
        let mut timing = crate::performance::InsertTimingCollector::new(
            crate::performance::InsertFlowKind::Single,
            false,
        );
        timing.op_started_at = op_started_at;

        let mut clipboard_monitor_guard = ClipboardMonitoringPauseGuard::pause(
            app_handle,
            "[coordinator::execute_single_insert]",
        );

        let prev_snapshot = previous_window_snapshot(state)?;
        let _session_guard = begin_main_window_insert_guard(state, &prev_snapshot)?;

        let content = crate::services::get_content(app_handle, content_id)?;
        let template_values = template_values.unwrap_or_default();

        // Sanitize template variable values before rendering to prevent
        // control character injection (e.g. \n in terminal scenarios causing
        // command execution). The terminal status is determined from the
        // previous window snapshot — the paste target captured before the
        // PressInsert window came to the foreground.
        let target_is_terminal = prev_snapshot
            .as_ref()
            .and_then(|w| w.window_handle.as_deref())
            .map(|h| crate::shortcut::foreground::is_terminal_target(Some(h)))
            .unwrap_or(false);
        let sanitized_values =
            crate::template::sanitize_template_values(&template_values, target_is_terminal);

        let insert_part = match prepare_insert_part_from_content(&content, &sanitized_values) {
            Ok(part) => part,
            Err(error) => {
                if should_skip_file_prepare_error(content.content_type, &error) {
                    self.reset_to_idle();
                    return Ok(build_insert_success_result());
                }
                return Err(error);
            }
        };

        let is_file_content = insert_part.is_file();
        let thresholds = get_insert_flow_thresholds(is_file_content);
        timing.is_file_content = is_file_content;

        // ── Clipboard write ───────────────────────────────────────────
        let clipboard_write_started_at = std::time::Instant::now();
        let clipboard_mode = match copy_insert_part_to_clipboard_with_mode(&insert_part) {
            Ok(mode) => mode,
            Err(error) => {
                if should_skip_insert_part_copy_error(&insert_part, &error) {
                    self.reset_to_idle();
                    return Ok(build_insert_success_result());
                }
                // Restore the user's original clipboard content since we
                // failed to write the insert content.
                clipboard_monitor_guard.restore_clipboard();
                return Err(format!("Failed to copy to clipboard: {}", error));
            }
        };
        log_stage_timing(
            "[coordinator]",
            "clipboard_write",
            clipboard_write_started_at,
        );
        timing.record_clipboard_write(clipboard_write_started_at);

        // ── Clipboard wait ────────────────────────────────────────────
        self.begin_clipboard_wait();
        let clipboard_ready_started_at = std::time::Instant::now();
        let clipboard_ready = wait_for_insert_part_clipboard_ready(
            &insert_part,
            clipboard_mode.uses_file_list_readiness(),
            thresholds,
        )
        .await;
        if !clipboard_ready {
            tracing::warn!("Clipboard readiness not confirmed within timeout");
        }
        log_stage_timing(
            "[coordinator]",
            "clipboard_ready_wait",
            clipboard_ready_started_at,
        );
        timing.record_clipboard_ready_wait(clipboard_ready_started_at);

        // ── Focus prepare ─────────────────────────────────────────────
        self.begin_focus_prepare();
        let prepared_insert = prepare_main_window_insert(
            app_handle,
            state,
            InsertFlowKind::Single,
            is_file_content,
            "[coordinator]",
            FocusPreparationOptions {
                unsupported_focus_log: Some(
                    "[coordinator] Focus confirmation unsupported, using fallback wait",
                ),
                unconfirmed_focus_log:
                    "[coordinator] Focus not confirmed before paste, proceeding as best effort",
                stability_timeout_log: Some(
                    "[coordinator] Focus stability window timed out for image payload, continuing",
                ),
                focus_stage_name: Some("focus_restore"),
            },
        )
        .await?;
        timing.record_window_action(prepared_insert.window_action_started_at);
        timing.record_focus_restore(prepared_insert.focus_restore_started_at);

        // ── Paste ─────────────────────────────────────────────────────
        self.begin_inserting();
        let paste_stage_started_at = std::time::Instant::now();
        let paste_hotkey_mode = if is_foreground_terminal_app() {
            PasteHotkeyMode::CtrlShiftV
        } else {
            PasteHotkeyMode::Standard
        };
        let paste_result = simulate_paste_internal(paste_hotkey_mode);
        log_stage_timing("[coordinator]", "paste_dispatch", paste_stage_started_at);
        timing.record_paste_dispatch(paste_stage_started_at);

        // ── Restore ───────────────────────────────────────────────────
        self.begin_restoring();
        let restore_started_at = std::time::Instant::now();
        prepared_insert
            .window_session
            .restore_if_needed(
                app_handle,
                state,
                thresholds.post_paste_restore_delay_ms,
                "[coordinator]",
            )
            .await;
        timing.record_post_paste_restore_wait(restore_started_at);

        self.reset_to_idle();

        // ── Result ────────────────────────────────────────────────────
        let timing_outcome = match &paste_result {
            Ok(_) => crate::performance::InsertOutcome::Success,
            Err(_) => crate::performance::InsertOutcome::ManualPaste,
        };
        crate::performance::emit_insert_timing(app_handle, timing.build(timing_outcome));

        match paste_result {
            Ok(_) => {
                log_stage_timing("[coordinator]", "total", op_started_at);
                Ok(build_insert_success_result())
            }
            Err(e) => {
                log_stage_timing("[coordinator]", "total", op_started_at);
                let paste_hotkey_label = if is_foreground_terminal_app() {
                    PasteHotkeyMode::CtrlShiftV
                } else {
                    PasteHotkeyMode::Standard
                }
                .effective_paste_label();
                Ok(build_manual_paste_result(format!(
                    "Copied to clipboard, please use {} to paste manually. ({})",
                    paste_hotkey_label, e
                )))
            }
        }
    }
}

/// `ShortcutGlobalState` is a thin newtype wrapper around `InsertCoordinator`.
///
/// This preserves backward compatibility with Tauri's `State<'_, ShortcutGlobalState>`
/// injection while all actual state lives in the Coordinator.
///
/// The `Deref` impl allows existing code that accesses `previous_window` and
/// `is_window_visible` fields to continue working without changes.
pub struct ShortcutGlobalState {
    pub(crate) coordinator: InsertCoordinator,
}

impl std::ops::Deref for ShortcutGlobalState {
    type Target = InsertCoordinator;

    fn deref(&self) -> &Self::Target {
        &self.coordinator
    }
}

impl Default for ShortcutGlobalState {
    fn default() -> Self {
        Self::new()
    }
}

impl ShortcutGlobalState {
    pub fn new() -> Self {
        Self {
            coordinator: InsertCoordinator::new(),
        }
    }
}
