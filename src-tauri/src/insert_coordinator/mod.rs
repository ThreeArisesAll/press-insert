//! Insert flow coordinator — session and window state for the insert pipeline.
//!
//! ponytail: InsertPhase state machine removed — it was pure diagnostics
//! with no production consumers. Phase tracking replaced by tracing::debug!
//! at call sites.

#[cfg(test)]
mod tests;

use std::sync::Mutex;

use crate::insert_session::{
    clear_insert_session, derive_focus_target, ensure_insert_session_available,
    ForegroundWindowInfo, InsertSession, InsertSessionOwner,
};
use crate::shortcut::clipboard_ops::ClipboardMonitoringPauseGuard;
use crate::shortcut::foreground::previous_window_snapshot;
use crate::shortcut::insert_flow::{
    begin_main_window_insert_guard, execute_insert_sequence, log_stage_timing,
    prepare_main_window_insert,
};
use crate::shortcut::types::{
    build_insert_success_result, build_manual_paste_result, get_insert_flow_thresholds,
    prepare_insert_part_from_content, should_skip_file_prepare_error, CopyPasteResult,
    FocusPreparationOptions, InsertFlowKind, PasteHotkeyMode,
};
use crate::ErrorContext;
use tauri::AppHandle;

/// Insert flow coordinator — the central state holder for the entire
/// insert pipeline.
///
/// Holds session state, previous window info, and window visibility.
pub struct InsertCoordinator {
    /// Active insert session (if any).
    pub(crate) active_insert_session: Mutex<Option<InsertSession>>,
    /// Previously focused window (paste target).
    pub(crate) previous_window: Mutex<Option<ForegroundWindowInfo>>,
    /// Whether the main window is currently visible.
    pub(crate) is_window_visible: Mutex<bool>,
}

impl Default for InsertCoordinator {
    fn default() -> Self {
        Self::new()
    }
}

impl InsertCoordinator {
    pub fn new() -> Self {
        Self {
            active_insert_session: Mutex::new(None),
            previous_window: Mutex::new(None),
            is_window_visible: Mutex::new(false),
        }
    }

    /// Cancel any active session — used by panic recovery paths.
    /// ponytail: was a 2-step phase transition, now just clears the session.
    pub fn cancel(&self) {
        let _ = clear_insert_session(self, InsertSessionOwner::DirectInsert);
        let _ = clear_insert_session(self, InsertSessionOwner::MainWindow);
    }

    // ── Session management (delegates to insert_session functions) ────

    /// Ensure no conflicting insert session is active.
    pub(crate) fn ensure_session_available(&self, owner: InsertSessionOwner) -> Result<(), String> {
        ensure_insert_session_available(self, owner)
    }

    /// Clear the insert session for the given owner.
    pub(crate) fn clear_session(&self, owner: InsertSessionOwner) -> Result<(), String> {
        clear_insert_session(self, owner)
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
        tracing::debug!(context = "[coordinator]", stage = "clipboard_prepare", "Insert phase");

        match self
            .execute_single_insert_inner(app_handle, state, content_id, template_values)
            .await
        {
            Ok(result) => Ok(result),
            Err(e) => {
                tracing::warn!(context = "[coordinator]", error = %e, "Insert failed");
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

        let _clipboard_monitor_guard = ClipboardMonitoringPauseGuard::pause(
            app_handle,
            "[coordinator::execute_single_insert]",
        );

        let prev_snapshot = previous_window_snapshot(state)?;
        let _session_guard = begin_main_window_insert_guard(state, &prev_snapshot)?;

        let content = crate::services::get_content(app_handle, content_id)?;
        let template_values = template_values.unwrap_or_default();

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
                    return Ok(build_insert_success_result());
                }
                return Err(error);
            }
        };

        let is_file_content = insert_part.is_file();
        let thresholds = get_insert_flow_thresholds(is_file_content);
        timing.is_file_content = is_file_content;

        // ── Focus prepare ─────────────────────────────────────────────
        tracing::debug!(context = "[coordinator]", stage = "focus_prepare", "Insert phase");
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

        // ── Paste via execute_insert_sequence ──────────────────────────
        // ponytail: unified to use execute_insert_sequence — handles clipboard
        // write, readiness wait, per-part focus check, and paste simulation.
        tracing::debug!(context = "[coordinator]", stage = "paste", "Insert phase");
        let paste_dispatch_started_at = std::time::Instant::now();
        let sequence_parts = vec![insert_part];
        let paste_error = execute_insert_sequence(
            &sequence_parts,
            app_handle,
            state,
            "[coordinator]",
            "insert part",
            prepared_insert.focus_confirm_supported,
            false, // no auto-append space for single insert
        )
        .await;
        log_stage_timing("[coordinator]", "paste_dispatch", paste_dispatch_started_at);
        timing.record_paste_dispatch(paste_dispatch_started_at);

        // ── Restore ───────────────────────────────────────────────────
        tracing::debug!(context = "[coordinator]", stage = "restore", "Insert phase");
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

        // ── Result ────────────────────────────────────────────────────
        let timing_outcome = match &paste_error {
            None => crate::performance::InsertOutcome::Success,
            Some(_) => crate::performance::InsertOutcome::ManualPaste,
        };
        crate::performance::emit_insert_timing(app_handle, timing.build(timing_outcome));

        match paste_error {
            None => {
                log_stage_timing("[coordinator]", "total", op_started_at);
                Ok(build_insert_success_result())
            }
            Some(e) => {
                log_stage_timing("[coordinator]", "total", op_started_at);
                let paste_hotkey_label = if crate::shortcut::foreground::is_foreground_terminal_app() {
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
/// injection.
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
