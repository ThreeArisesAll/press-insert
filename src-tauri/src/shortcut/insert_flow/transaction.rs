//! Clipboard-backed insert transaction execution.
//!
//! This module owns the transaction ordering invariant: capture clipboard,
//! prepare the caller lifecycle, execute every planned part, finalize the
//! lifecycle, then restore the clipboard while preserving the primary error.

use super::focus;
use crate::insert_session::ForegroundWindowInfo;
use crate::shortcut::clipboard_ops::{
    wait_for_insert_part_clipboard_ready, ClipboardBackend, ClipboardMonitoringPauseGuard,
    NativeClipboardBackend,
};
use crate::shortcut::foreground::InsertTarget;
use crate::shortcut::insert_plan::create_insert_plan;
use crate::shortcut::paste::simulate_paste_internal;
use crate::shortcut::types::{
    detect_skippable_file_payload_error, format_insert_sequence_part_error,
    get_insert_flow_thresholds, should_skip_insert_part_copy_error, InsertFlowThresholds,
    InsertPart, PasteHotkeyMode, INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS,
};
use tauri::{AppHandle, Runtime};

/// Typed error from a finalized insert transaction.
#[derive(Debug)]
pub enum InsertSequenceError {
    /// No restorable external application was captured for this insert.
    /// No clipboard write or paste attempt has occurred.
    TargetUnavailable(String),
    /// Paste simulation API call failed (`simulate_paste_internal` returned
    /// `Err`). Content IS in clipboard — the copy succeeded but the paste
    /// keystroke could not be sent.
    PasteSimulation(String),
    /// Focus drifted away from the target application during a multi-part
    /// insert and could not be restored. The paste for this part was
    /// **intentionally aborted** to prevent content injection into the wrong
    /// window. Content IS in clipboard.
    FocusDriftAbort(String),
    /// Clipboard preparation failed, ownership was lost before paste, or all
    /// parts were skipped.
    ClipboardCopy(String),
}

impl std::fmt::Display for InsertSequenceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TargetUnavailable(msg)
            | Self::PasteSimulation(msg)
            | Self::FocusDriftAbort(msg)
            | Self::ClipboardCopy(msg) => f.write_str(msg),
        }
    }
}

impl InsertSequenceError {
    fn replace_message(self, message: String) -> Self {
        match self {
            Self::TargetUnavailable(_) => Self::TargetUnavailable(message),
            Self::PasteSimulation(_) => Self::PasteSimulation(message),
            Self::FocusDriftAbort(_) => Self::FocusDriftAbort(message),
            Self::ClipboardCopy(_) => Self::ClipboardCopy(message),
        }
    }
}

#[derive(Debug)]
pub(crate) struct InsertTransactionError {
    sequence_error: InsertSequenceError,
    cleanup_failed: bool,
}

impl InsertTransactionError {
    fn new(sequence_error: InsertSequenceError) -> Self {
        Self {
            sequence_error,
            cleanup_failed: false,
        }
    }

    fn with_cleanup_failure(sequence_error: InsertSequenceError, cleanup_error: String) -> Self {
        let message = format!("{sequence_error}; additionally, {cleanup_error}");
        Self {
            sequence_error: sequence_error.replace_message(message),
            cleanup_failed: true,
        }
    }

    pub(crate) fn cleanup_failed(&self) -> bool {
        self.cleanup_failed
    }

    pub(crate) fn into_sequence_error(self) -> InsertSequenceError {
        self.sequence_error
    }

    #[cfg(all(test, feature = "tauri-test"))]
    fn sequence_error(&self) -> &InsertSequenceError {
        &self.sequence_error
    }
}

impl std::fmt::Display for InsertTransactionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.sequence_error.fmt(f)
    }
}

pub(crate) trait InsertExecutionLifecycle {
    async fn prepare(&mut self) -> Result<(), InsertSequenceError>;
    async fn finalize(self, post_paste_restore_delay_ms: u64);
}

pub(crate) struct InsertTransactionRequest<'a> {
    pub sequence_parts: &'a [InsertPart],
    pub target: &'a InsertTarget,
    pub log_prefix: &'a str,
    pub error_part_label: &'a str,
    pub separator: &'a str,
    pub sentence_end: &'a str,
}

trait InsertExecutionPlatform {
    async fn wait_for_clipboard_ready(
        &mut self,
        part: &InsertPart,
        thresholds: InsertFlowThresholds,
    ) -> bool;

    async fn wait_for_focus_stability(
        &mut self,
        target_application: &ForegroundWindowInfo,
        part_is_file: bool,
        thresholds: InsertFlowThresholds,
        timeout_log: &str,
    );

    async fn ensure_target_focus(
        &mut self,
        target_application: &ForegroundWindowInfo,
        log_prefix: &str,
        part_index: usize,
    ) -> bool;

    fn simulate_paste(&mut self, mode: PasteHotkeyMode) -> Result<(), String>;
    async fn delay(&mut self, delay_ms: u64);
}

struct NativeInsertExecutionPlatform;

impl InsertExecutionPlatform for NativeInsertExecutionPlatform {
    async fn wait_for_clipboard_ready(
        &mut self,
        part: &InsertPart,
        thresholds: InsertFlowThresholds,
    ) -> bool {
        wait_for_insert_part_clipboard_ready(part, thresholds).await
    }

    async fn wait_for_focus_stability(
        &mut self,
        target_application: &ForegroundWindowInfo,
        part_is_file: bool,
        thresholds: InsertFlowThresholds,
        timeout_log: &str,
    ) {
        focus::maybe_wait_for_focus_stability_for_part(
            target_application,
            part_is_file,
            thresholds,
            timeout_log,
            None,
        )
        .await;
    }

    async fn ensure_target_focus(
        &mut self,
        target_application: &ForegroundWindowInfo,
        log_prefix: &str,
        part_index: usize,
    ) -> bool {
        focus::ensure_target_focus_before_paste(target_application, log_prefix, part_index).await
    }

    fn simulate_paste(&mut self, mode: PasteHotkeyMode) -> Result<(), String> {
        simulate_paste_internal(mode)
    }

    async fn delay(&mut self, delay_ms: u64) {
        tokio::time::sleep(tokio::time::Duration::from_millis(delay_ms)).await;
    }
}

/// Execute and finalize a complete clipboard-backed insert transaction.
pub(crate) async fn execute_insert_transaction<R, L>(
    app_handle: &AppHandle<R>,
    lifecycle: L,
    request: InsertTransactionRequest<'_>,
) -> Result<(), InsertTransactionError>
where
    R: Runtime,
    L: InsertExecutionLifecycle,
{
    let mut platform = NativeInsertExecutionPlatform;
    execute_insert_transaction_with_adapters(
        app_handle,
        NativeClipboardBackend,
        &mut platform,
        lifecycle,
        request,
    )
    .await
}

async fn execute_insert_transaction_with_adapters<R, B, P, L>(
    app_handle: &AppHandle<R>,
    clipboard_backend: B,
    platform: &mut P,
    mut lifecycle: L,
    request: InsertTransactionRequest<'_>,
) -> Result<(), InsertTransactionError>
where
    R: Runtime,
    B: ClipboardBackend,
    P: InsertExecutionPlatform,
    L: InsertExecutionLifecycle,
{
    let mut clipboard_guard = ClipboardMonitoringPauseGuard::pause_with_backend(
        app_handle,
        request.log_prefix,
        clipboard_backend,
    )
    .map_err(|error| InsertTransactionError::new(InsertSequenceError::ClipboardCopy(error)))?;

    if let Err(error) = lifecycle.prepare().await {
        return match clipboard_guard.restore_clipboard() {
            Ok(()) => Err(InsertTransactionError::new(error)),
            Err(cleanup_error) => Err(InsertTransactionError::with_cleanup_failure(
                error,
                cleanup_error,
            )),
        };
    }

    let insert_error =
        execute_insert_sequence_with_platform(&mut clipboard_guard, platform, &request).await;

    let post_paste_restore_delay_ms =
        get_insert_flow_thresholds(request.sequence_parts.iter().any(InsertPart::is_file))
            .post_paste_restore_delay_ms;
    lifecycle.finalize(post_paste_restore_delay_ms).await;

    if matches!(
        insert_error.as_ref(),
        None | Some(InsertSequenceError::PasteSimulation(_))
    ) {
        platform.delay(post_paste_restore_delay_ms).await;
    }

    let restore_result = clipboard_guard.restore_clipboard();
    match (insert_error, restore_result) {
        (None, Ok(())) => Ok(()),
        (Some(error), Ok(())) => Err(InsertTransactionError::new(error)),
        (None, Err(cleanup_error)) => Err(InsertTransactionError {
            sequence_error: InsertSequenceError::ClipboardCopy(cleanup_error),
            cleanup_failed: true,
        }),
        (Some(error), Err(cleanup_error)) => Err(InsertTransactionError::with_cleanup_failure(
            error,
            cleanup_error,
        )),
    }
}

/// Execute an insert sequence by iterating over the planned parts.
///
/// Uses [`create_insert_plan`] to batch consecutive text parts. File payload
/// availability is checked here because it can change between planning and
/// execution. Inter-part delays are applied between planned parts.
///
/// # Focus stability contract
///
/// `target_application` is an immutable snapshot captured before this insert
/// begins. Each paste step checks that exact target; if focus drifts during a
/// multi-part insert and cannot be restored, the paste is aborted.
///
/// Returns `None` on success, or `Some(error_message)` if a clipboard or paste
/// operation fails.
async fn execute_insert_sequence_with_platform<R, B, P>(
    clipboard_guard: &mut ClipboardMonitoringPauseGuard<R, B>,
    platform: &mut P,
    request: &InsertTransactionRequest<'_>,
) -> Option<InsertSequenceError>
where
    R: Runtime,
    B: ClipboardBackend,
    P: InsertExecutionPlatform,
{
    let plan = create_insert_plan(
        request.sequence_parts,
        request.separator,
        request.sentence_end,
    );
    let mut pasted_parts = 0usize;
    let mut skipped_parts = 0usize;

    for (plan_index, entry) in plan.iter().enumerate() {
        let part = &entry.part;
        let part_index = entry.source_index;

        if let Some(error) = detect_skippable_file_payload_error(part) {
            if should_skip_insert_part_copy_error(part, &error) {
                skipped_parts += 1;
                tracing::warn!(
                    context = request.log_prefix,
                    label = request.error_part_label,
                    part_index,
                    "Skipping part due to unavailable file payload"
                );
                continue;
            }
        }

        if let Err(error) = paste_sequence_part(
            part,
            clipboard_guard,
            platform,
            request.target,
            request.log_prefix,
            request.error_part_label,
            part_index,
        )
        .await
        {
            // Include context about how many parts were already pasted so the
            // user understands the partial state.
            let total_parts = plan.len();
            return Some(if pasted_parts > 0 {
                let msg = format!(
                    "{} ({} of {} parts pasted successfully before failure)",
                    error, pasted_parts, total_parts
                );
                error.replace_message(msg)
            } else {
                error
            });
        }
        pasted_parts += 1;

        if plan_index + 1 < plan.len() {
            let inter_part_delay_ms = if part.is_file() {
                INTER_PART_FILE_DELAY_MS
            } else {
                INTER_PART_TEXT_DELAY_MS
            };
            tokio::time::sleep(tokio::time::Duration::from_millis(inter_part_delay_ms)).await;
        }
    }

    if pasted_parts == 0 && skipped_parts > 0 {
        tracing::warn!(
            context = request.log_prefix,
            skipped = skipped_parts,
            "All parts were skipped due to unavailable file payloads"
        );
        return Some(InsertSequenceError::ClipboardCopy(format!(
            "All {} part(s) were skipped due to unavailable file payloads",
            skipped_parts
        )));
    } else if skipped_parts > 0 {
        tracing::info!(
            context = request.log_prefix,
            pasted = pasted_parts,
            skipped = skipped_parts,
            "Completed sequence with skipped parts"
        );
    }

    None
}

async fn paste_sequence_part<R, B, P>(
    part: &InsertPart,
    clipboard_guard: &mut ClipboardMonitoringPauseGuard<R, B>,
    platform: &mut P,
    target: &InsertTarget,
    log_prefix: &str,
    error_part_label: &str,
    part_index: usize,
) -> Result<(), InsertSequenceError>
where
    R: Runtime,
    B: ClipboardBackend,
    P: InsertExecutionPlatform,
{
    let target_application = target.application();
    let part_is_file = part.is_file();
    let part_thresholds = get_insert_flow_thresholds(part_is_file);

    if let Err(error) = clipboard_guard.write_insert_part(part) {
        return Err(InsertSequenceError::ClipboardCopy(
            format_insert_sequence_part_error("copy", error_part_label, part_index, &error),
        ));
    }

    let clipboard_strategy = if part.is_file() { "file-list" } else { "text" };
    tracing::debug!(
        context = log_prefix,
        part_index = part_index,
        strategy = clipboard_strategy,
        "Clipboard payload strategy for part"
    );

    let clipboard_ready = platform
        .wait_for_clipboard_ready(part, part_thresholds)
        .await;
    if !clipboard_ready {
        tracing::warn!(
            context = log_prefix,
            part_index = part_index,
            "Clipboard readiness not fully confirmed"
        );
    }

    platform
        .wait_for_focus_stability(
            target_application,
            part_is_file,
            part_thresholds,
            &format!(
                "{} Focus stability wait timed out for file part {}",
                log_prefix, part_index
            ),
        )
        .await;

    // Per-part focus verification: before pasting each part, verify focus is
    // still on the target application. If not, attempt to restore it.
    //
    // A main-window or Direct Insert target must carry a strong native
    // identity. If focus cannot be confirmed after restoring that exact
    // snapshot, abort rather than sending paste to whichever app happens to
    // be foreground.
    if !platform
        .ensure_target_focus(target_application, log_prefix, part_index)
        .await
    {
        tracing::warn!(
            context = log_prefix,
            part_index,
            "Focus drifted during multi-part insert, aborting paste to prevent content leakage"
        );
        return Err(InsertSequenceError::FocusDriftAbort(
            format_insert_sequence_part_error(
                "paste",
                error_part_label,
                part_index,
                "Focus changed during multi-part insert; aborted to prevent pasting into the wrong window",
            ),
        ));
    }

    if let Err(error) = clipboard_guard.verify_insert_part_ownership() {
        return Err(InsertSequenceError::ClipboardCopy(
            format_insert_sequence_part_error("paste", error_part_label, part_index, &error),
        ));
    }

    if let Err(error) = platform.simulate_paste(target.paste_hotkey_mode()) {
        return Err(InsertSequenceError::PasteSimulation(
            format_insert_sequence_part_error(
                "paste",
                error_part_label,
                part_index,
                &error.to_string(),
            ),
        ));
    }

    Ok(())
}

#[cfg(all(test, feature = "tauri-test"))]
mod execution_transaction_tests;
