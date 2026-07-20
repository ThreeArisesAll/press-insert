//! Insert flow coordinator — session and window state for the insert pipeline.

#[cfg(test)]
mod tests;

use std::sync::Mutex;

use crate::insert_session::{
    clear_insert_session, ensure_insert_session_available, ForegroundWindowInfo, InsertSession,
    InsertSessionOwner,
};
use crate::shortcut::clipboard_ops::ClipboardMonitoringPauseGuard;
use crate::shortcut::insert_flow::{
    begin_main_window_insert_guard, execute_insert_sequence, log_stage_timing,
    prepare_main_window_insert,
};
use crate::shortcut::types::{
    build_insert_success_result, build_manual_paste_result, get_insert_flow_thresholds,
    prepare_insert_part_from_content, should_skip_file_prepare_error, CopyPasteResult,
    FocusPreparationOptions, InsertFlowKind, PasteHotkeyMode,
};
use tauri::AppHandle;

/// Global state for the insert pipeline — session, window, and previous-window
/// tracking. Registered as a Tauri managed state.
pub struct ShortcutGlobalState {
    /// Active insert session (if any).
    pub(crate) active_insert_session: Mutex<Option<InsertSession>>,
    /// Previously focused window (paste target).
    pub(crate) target_application: Mutex<Option<ForegroundWindowInfo>>,
    /// Whether the main window is currently visible.
    pub(crate) is_window_visible: Mutex<bool>,
}

impl ShortcutGlobalState {
    pub fn new() -> Self {
        Self {
            active_insert_session: Mutex::new(None),
            target_application: Mutex::new(None),
            is_window_visible: Mutex::new(false),
        }
    }

    /// Cancel any active session — used by panic recovery paths.
    pub fn cancel(&self) {
        let _ = clear_insert_session(self, InsertSessionOwner::DirectInsert);
        let _ = clear_insert_session(self, InsertSessionOwner::MainWindow);
    }

    // ── Target application ───────────────────────────────────────────────

    pub fn set_target_application(&self, window: Option<ForegroundWindowInfo>) {
        *self
            .target_application
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = window;
    }

    pub fn target_application_snapshot(&self) -> Option<ForegroundWindowInfo> {
        self.target_application
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    // ── Insert flow orchestration ─────────────────────────────────────

    /// Execute the full single-content insert pipeline.
    ///
    /// Orchestrates: session check → clipboard write → clipboard wait →
    /// focus prepare → paste simulation → window restore.
    pub(crate) async fn execute_single_insert(
        &self,
        app_handle: &AppHandle,
        content_id: i64,
        template_values: Option<std::collections::HashMap<String, String>>,
    ) -> Result<CopyPasteResult, String> {
        tracing::debug!(
            context = "[coordinator]",
            stage = "clipboard_prepare",
            "Insert phase"
        );

        self.execute_single_insert_inner(app_handle, content_id, template_values)
            .await
            .map_err(|e| {
                tracing::warn!(context = "[coordinator]", error = %e, "Insert failed");
                e
            })
    }

    async fn execute_single_insert_inner(
        &self,
        app_handle: &AppHandle,
        content_id: i64,
        template_values: Option<std::collections::HashMap<String, String>>,
    ) -> Result<CopyPasteResult, String> {
        ensure_insert_session_available(self, InsertSessionOwner::MainWindow)?;

        let op_started_at = std::time::Instant::now();
        let mut timing = crate::performance::InsertTimingCollector::new(
            crate::performance::InsertFlowKind::SingleToken,
            false,
            op_started_at,
        );

        let _clipboard_monitor_guard = ClipboardMonitoringPauseGuard::pause(
            app_handle,
            "[coordinator::execute_single_insert]",
        );

        let prev_snapshot = self.target_application_snapshot();
        let _session_guard = begin_main_window_insert_guard(self, &prev_snapshot)?;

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
        tracing::debug!(
            context = "[coordinator]",
            stage = "focus_prepare",
            "Insert phase"
        );
        let prepared_insert = prepare_main_window_insert(
            app_handle,
            self,
            InsertFlowKind::SingleToken,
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
        tracing::debug!(context = "[coordinator]", stage = "paste", "Insert phase");
        let paste_dispatch_started_at = std::time::Instant::now();
        let sequence_parts = vec![insert_part];
        let paste_error = execute_insert_sequence(
            &sequence_parts,
            app_handle,
            self,
            "[coordinator]",
            "insert part",
            prepared_insert.focus_confirm_supported,
            "", // no separator for single insert
            "", // no sentence-end for single insert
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
                self,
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
        log_stage_timing("[coordinator]", "total", op_started_at);

        match paste_error {
            None => Ok(build_insert_success_result()),
            Some(e) => {
                let paste_hotkey_label =
                    if crate::shortcut::foreground::is_foreground_terminal_app() {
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
