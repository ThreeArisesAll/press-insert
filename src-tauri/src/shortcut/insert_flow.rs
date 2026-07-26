//! Insert-flow orchestrator — the central conductor that ties clipboard
//! operations, paste simulation, and focus management into a single
//! end-to-end sequence.
//!
//! The pipeline:
//! 1. [`crate::shortcut::insert_step::plan_insert_sequence`] — pure planning.
//! 2. For each [`crate::shortcut::insert_step::InsertStep`] in the plan: copy
//!    to clipboard, confirm it's ready, paste, apply inter-part delay.
//! 3. After the last part: restore focus to the previous foreground window.
//!
//! The public entry point is [`execute_insert_sequence`].

use super::insert_step::{plan_insert_sequence, InsertStep};
use crate::insert_session::{
    begin_insert_session_atomic, derive_focus_target, end_main_window_input_flow,
    set_main_window_visibility, ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner,
    ShortcutGlobalState,
};
use crate::shortcut::clipboard_ops::{
    copy_insert_part_to_clipboard_with_mode, wait_for_insert_part_clipboard_ready,
};
use crate::shortcut::foreground::{
    ensure_focus_on_target_application, has_target_application_focus, validate_insert_target,
    TARGET_APPLICATION_FOCUS_FAILED_MESSAGE,
};
use crate::shortcut::paste::{simulate_alt_tab_internal, simulate_paste_for_app};
use crate::shortcut::types::{
    build_focus_restore_plan, format_insert_sequence_part_error, get_insert_flow_thresholds,
    FocusRestorePlan, InsertFlowKind, InsertFlowThresholds, InsertPart, INTER_PART_FILE_DELAY_MS,
    INTER_PART_TEXT_DELAY_MS, PER_PART_FOCUS_RESTORE_POLL_MS, PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
};
use crate::ErrorContext;
use tauri::{AppHandle, Manager, Runtime};

/// Typed error from `execute_insert_sequence`.
#[derive(Debug)]
pub enum InsertSequenceError {
    /// No restorable external application was captured for this insert.
    /// No clipboard write or paste attempt has occurred.
    TargetUnavailable(String),
    /// Paste simulation API call failed (`simulate_paste_for_app` returned
    /// `Err`). Content IS in clipboard — the copy succeeded but the paste
    /// keystroke could not be sent.
    PasteSimulation(String),
    /// Focus drifted away from the target application during a multi-part
    /// insert and could not be restored. The paste for this part was
    /// **intentionally aborted** to prevent content injection into the wrong
    /// window. Content IS in clipboard.
    FocusDriftAbort(String),
    /// Clipboard copy failed or all parts skipped — content is NOT in clipboard.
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

// ---------------------------------------------------------------------------
// Window transition helpers
// ---------------------------------------------------------------------------

/// Transition the main window out of the way before an insert operation.
///
/// Disables always-on-top, then hides or minimizes the window depending on
/// the current [`WindowBehaviorMode`]. Also marks the window as invisible in
/// the global state via [`set_main_window_visibility`].
pub(crate) fn apply_pre_insert_window_transition(
    window: &tauri::WebviewWindow,
    behavior_mode: &crate::window::WindowBehaviorMode,
    state: &ShortcutGlobalState,
    log_prefix: &str,
) -> Result<(), String> {
    if let Err(e) = window.set_always_on_top(false) {
        tracing::error!(context = log_prefix, error = %e, "Failed to disable always-on-top before window transition");
    }

    match behavior_mode {
        crate::window::WindowBehaviorMode::AlwaysOnTop => {
            tracing::info!(
                context = log_prefix,
                "Always-on-top mode: temporarily hiding to switch focus"
            );
            window.hide().context("Failed to hide window")?;
            tracing::info!(context = log_prefix, "Window hidden");
        }
        crate::window::WindowBehaviorMode::Normal => {
            window.minimize().context("Failed to minimize window")?;
            tracing::info!(context = log_prefix, "Window minimized to taskbar");
        }
        crate::window::WindowBehaviorMode::Minimize => {
            window.hide().context("Failed to hide window")?;
            tracing::info!(context = log_prefix, "Window hidden to tray");
        }
    }

    set_main_window_visibility(state, false)
}

/// RAII wrapper around the window transition performed at the start of an insert.
///
/// On [`InsertWindowSession::begin`] the main window is hidden/minimized
/// according to the current behavior mode. On
/// [`InsertWindowSession::restore_if_needed`] the window is restored to its
/// previous state (only for always-on-top mode).
pub(crate) struct InsertWindowSession {
    behavior_mode: crate::window::WindowBehaviorMode,
    window: tauri::WebviewWindow,
}

impl InsertWindowSession {
    pub(crate) fn begin(
        app_handle: &AppHandle,
        state: &ShortcutGlobalState,
        log_prefix: &str,
    ) -> Result<Self, String> {
        let (behavior_mode, window) = resolve_insert_window_context(app_handle, log_prefix)?;
        let window_action_started_at = std::time::Instant::now();

        apply_pre_insert_window_transition(&window, &behavior_mode, state, log_prefix)?;
        log_stage_timing(log_prefix, "window_action", window_action_started_at);

        Ok(Self {
            behavior_mode,
            window,
        })
    }

    pub(crate) fn behavior_mode(&self) -> &crate::window::WindowBehaviorMode {
        &self.behavior_mode
    }

    pub(crate) async fn restore_if_needed(
        &self,
        app_handle: &AppHandle,
        state: &ShortcutGlobalState,
        post_paste_restore_delay_ms: u64,
        log_prefix: &str,
    ) {
        restore_post_insert_window_if_needed(
            app_handle,
            &self.window,
            &self.behavior_mode,
            state,
            post_paste_restore_delay_ms,
            log_prefix,
        )
        .await;
    }

    fn restore_after_abort(&self, state: &ShortcutGlobalState, log_prefix: &str) {
        if matches!(
            self.behavior_mode,
            crate::window::WindowBehaviorMode::AlwaysOnTop
        ) {
            if let Err(error) = self.window.set_always_on_top(true) {
                tracing::error!(
                    context = log_prefix,
                    error = %error,
                    "Failed to restore always-on-top after aborted insert"
                );
            }
        }

        let _ = self.window.unminimize();
        if let Err(error) = self.window.show() {
            tracing::error!(
                context = log_prefix,
                error = %error,
                "Failed to show main window after aborted insert"
            );
        }
        if let Err(error) = self.window.set_focus() {
            tracing::error!(
                context = log_prefix,
                error = %error,
                "Failed to focus main window after aborted insert"
            );
        }
        if let Err(error) = set_main_window_visibility(state, true) {
            tracing::error!(
                context = log_prefix,
                error = %error,
                "Failed to restore main window visibility state after aborted insert"
            );
        }
    }
}

/// Result of [`prepare_main_window_insert`]: holds the window session.
pub(crate) struct PreparedMainWindowInsert {
    pub window_session: InsertWindowSession,
}

/// Activate the main-window insert flow.
///
/// Ensures an insert session is available, begins the session, calls
/// `activate_window`, and marks the window as visible. If either the window
/// activation or visibility update fails, the insert session is rolled back.
pub(crate) fn activate_main_window_input_flow<F>(
    state: &ShortcutGlobalState,
    target: Option<crate::insert_session::InsertTargetIdentity>,
    activate_window: F,
) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String>,
{
    // ponytail: atomic check-and-set closes the TOCTOU window that
    // ensure_insert_session_available + begin_insert_session left open
    // (see begin_insert_session_atomic doc). Same conflict error messages.
    begin_insert_session_atomic(state, InsertSessionOwner::MainWindow, target)?;

    if let Err(error) = activate_window() {
        let _ = end_main_window_input_flow(state);
        return Err(error);
    }

    if let Err(error) = set_main_window_visibility(state, true) {
        let _ = end_main_window_input_flow(state);
        return Err(error);
    }

    Ok(())
}

/// Create an [`InsertSessionGuard`] for the main-window insert flow.
///
/// Derives the focus target from the target application info (if any) and
/// delegates to [`InsertSessionGuard::new`].
pub(crate) fn begin_main_window_insert_guard<'a>(
    state: &'a ShortcutGlobalState,
    target_application: &Option<ForegroundWindowInfo>,
) -> Result<InsertSessionGuard<'a>, String> {
    InsertSessionGuard::new(
        state,
        InsertSessionOwner::MainWindow,
        target_application.as_ref().and_then(derive_focus_target),
    )
}

/// Full preparation for a main-window insert: hide/minimize the window, then
/// prepare focus on the previous application window.
///
/// Returns a [`PreparedMainWindowInsert`] containing the window session.
pub(crate) async fn prepare_main_window_insert(
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    target_application: &ForegroundWindowInfo,
    flow_kind: InsertFlowKind,
    has_file_payload: bool,
    log_prefix: &str,
) -> Result<PreparedMainWindowInsert, String> {
    validate_insert_target(Some(target_application))?;
    let window_session = InsertWindowSession::begin(app_handle, state, log_prefix)?;
    let focus_restore_plan =
        build_focus_restore_plan(flow_kind, window_session.behavior_mode(), has_file_payload);
    let focus_restore_started_at = std::time::Instant::now();
    let focus_result = prepare_focus_for_insert(
        target_application,
        log_prefix,
        focus_restore_plan,
        get_insert_flow_thresholds(has_file_payload),
        has_file_payload,
    )
    .await;
    log_stage_timing(log_prefix, "focus_restore", focus_restore_started_at);
    if let Err(error) = focus_result {
        window_session.restore_after_abort(state, log_prefix);
        return Err(error);
    }

    Ok(PreparedMainWindowInsert { window_session })
}

async fn restore_post_insert_window_if_needed(
    _app_handle: &AppHandle,
    window: &tauri::WebviewWindow,
    behavior_mode: &crate::window::WindowBehaviorMode,
    state: &ShortcutGlobalState,
    post_paste_restore_delay_ms: u64,
    log_prefix: &str,
) {
    if !matches!(
        behavior_mode,
        crate::window::WindowBehaviorMode::AlwaysOnTop
    ) {
        return;
    }

    let restore_wait_started_at = std::time::Instant::now();
    tokio::time::sleep(tokio::time::Duration::from_millis(
        post_paste_restore_delay_ms,
    ))
    .await;
    log_stage_timing(
        log_prefix,
        "post_paste_restore_wait",
        restore_wait_started_at,
    );

    tracing::info!(
        context = log_prefix,
        "Showing window for AlwaysOnTop mode (focus stays on target app)"
    );

    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        };

        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                let _ = SetWindowPos(
                    HWND(hwnd.0 as *mut _),
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOACTIVATE,
                );
            }
        }
    }

    #[cfg(not(windows))]
    {
        let _ = window.show();
        if let Err(e) = window.set_always_on_top(true) {
            tracing::error!(context = log_prefix, error = %e, "Failed to set always-on-top during post-paste restore");
        }
    }

    if let Ok(mut guard) = state
        .is_window_visible
        .lock()
        .context("Failed to lock is_window_visible")
    {
        *guard = true;
    }

    tracing::info!(
        context = log_prefix,
        "Window kept visible with always-on-top"
    );
}

fn resolve_insert_window_context(
    app_handle: &AppHandle,
    log_prefix: &str,
) -> Result<(crate::window::WindowBehaviorMode, tauri::WebviewWindow), String> {
    let window_state = app_handle.state::<crate::window::WindowState>();
    let behavior_mode = window_state
        .behavior_mode
        .lock()
        .context("Failed to lock window state")?
        .clone();
    tracing::debug!(context = log_prefix, mode = ?behavior_mode, "Behavior mode");

    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;

    Ok((behavior_mode, window))
}

/// Log the elapsed time of an insert-flow stage to stderr.
pub(crate) fn log_stage_timing(log_prefix: &str, stage_name: &str, started_at: std::time::Instant) {
    tracing::debug!(
        context = log_prefix,
        stage = stage_name,
        elapsed_ms = started_at.elapsed().as_millis() as u64,
        "Stage timing"
    );
}

async fn ensure_focus_on_target_application_with_retry(
    target_application: &ForegroundWindowInfo,
    log_prefix: &str,
    focus_timeout_ms: u64,
    poll_interval_ms: u64,
    allow_alt_tab_fallback: bool,
) -> bool {
    if focus_timeout_ms == 0 {
        return has_target_application_focus(target_application);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(focus_timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
    let mut attempt = 0usize;
    let mut alt_tab_attempted = false;

    while started_at.elapsed() < timeout {
        if has_target_application_focus(target_application) {
            if attempt > 1 {
                tracing::debug!(
                    context = log_prefix,
                    attempts = attempt,
                    "Target application focus confirmed"
                );
            }
            return true;
        }

        attempt += 1;

        if attempt > 2 {
            if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
                tracing::warn!(
                    context = log_prefix,
                    error = %error,
                    "Target application focus restore attempt failed"
                );
            }
        }

        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        if allow_alt_tab_fallback && !alt_tab_attempted && elapsed_ms >= (focus_timeout_ms / 2) {
            tracing::debug!(
                context = log_prefix,
                "Target application focus still missing, trying Alt+Tab fallback"
            );
            if let Err(error) = simulate_alt_tab_internal() {
                tracing::error!(context = log_prefix, error = %error, "Alt+Tab fallback failed");
            }
            alt_tab_attempted = true;
        }

        let remaining = timeout.saturating_sub(started_at.elapsed());
        if remaining.is_zero() {
            break;
        }
        tokio::time::sleep(std::cmp::min(poll, remaining)).await;
    }

    if !has_target_application_focus(target_application) {
        tracing::warn!(
            context = log_prefix,
            "Target application focus not confirmed before paste"
        );
        return false;
    }

    true
}

async fn prepare_focus_for_insert(
    target_application: &ForegroundWindowInfo,
    log_prefix: &str,
    plan: FocusRestorePlan,
    thresholds: InsertFlowThresholds,
    allow_alt_tab_fallback: bool,
) -> Result<(), String> {
    if plan.transition_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(plan.transition_wait_ms)).await;
    }

    if plan.restore_focus_after_transition {
        if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
            tracing::warn!(
                context = log_prefix,
                error = %error,
                "Initial target application focus restore failed"
            );
        }
    }

    if plan.post_restore_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(
            plan.post_restore_wait_ms,
        ))
        .await;
    }

    if plan.restore_focus_for_file_payload {
        if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
            tracing::warn!(
                context = log_prefix,
                error = %error,
                "File insert target application focus restore failed"
            );
        }
    }

    let focus_ready = ensure_focus_on_target_application_with_retry(
        target_application,
        log_prefix,
        thresholds.focus_confirm_timeout_ms,
        thresholds.focus_poll_interval_ms,
        allow_alt_tab_fallback,
    )
    .await;

    if !focus_ready {
        tracing::warn!(
            context = log_prefix,
            "Target application focus could not be confirmed; aborting insert"
        );
        return Err(TARGET_APPLICATION_FOCUS_FAILED_MESSAGE.to_string());
    }

    maybe_wait_for_focus_stability_for_part(
        target_application,
        plan.restore_focus_for_file_payload,
        thresholds,
        &format!("{} Focus stability wait timed out, continuing", log_prefix),
        Some(log_prefix),
    )
    .await;

    Ok(())
}

async fn maybe_wait_for_focus_stability_for_part(
    target_application: &ForegroundWindowInfo,
    is_file_part: bool,
    thresholds: InsertFlowThresholds,
    timeout_log: &str,
    stage_log_prefix: Option<&str>,
) {
    if !is_file_part {
        return;
    }

    let started_at = std::time::Instant::now();
    // ponytail: inlined wait_for_focus_stability
    let stable = {
        let timeout_ms = thresholds.file_focus_stability_timeout_ms;
        let poll_interval_ms = thresholds.focus_poll_interval_ms;

        if timeout_ms == 0 {
            true
        } else {
            let started_at = std::time::Instant::now();
            let timeout = std::time::Duration::from_millis(timeout_ms);
            let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
            let mut consecutive_hits = 0usize;

            while started_at.elapsed() < timeout {
                if has_target_application_focus(target_application) {
                    consecutive_hits += 1;
                    if consecutive_hits >= 2 {
                        break;
                    }
                } else {
                    consecutive_hits = 0;
                }
                tokio::time::sleep(poll).await;
            }

            consecutive_hits >= 2
        }
    };

    if !stable {
        tracing::warn!("{}", timeout_log);
    }

    if let Some(log_prefix) = stage_log_prefix {
        log_stage_timing(log_prefix, "focus_stability_wait", started_at);
    }
}

/// Execute an insert sequence by iterating over the planned steps.
///
/// Uses [`plan_insert_sequence`] to determine which parts to paste and which
/// to skip, then performs the actual clipboard copy and paste simulation for
/// each paste step. Consecutive text parts are batched into a single clipboard
/// write. Inter-part delays are applied between paste steps.
///
/// # Focus stability contract
///
/// `target_application` is an immutable snapshot captured before this insert
/// begins. Each paste step checks that exact target; if focus drifts during a
/// multi-part insert and cannot be restored, the paste is aborted.
///
/// Returns `None` on success, or `Some(error_message)` if a clipboard or paste
/// operation fails.
pub async fn execute_insert_sequence<R: Runtime>(
    sequence_parts: &[InsertPart],
    app_handle: &AppHandle<R>,
    target_application: Option<&ForegroundWindowInfo>,
    log_prefix: &str,
    error_part_label: &str,
    separator: &str,
    sentence_end: &str,
) -> Option<InsertSequenceError> {
    let target_application = match validate_insert_target(target_application) {
        Ok(target_application) => target_application,
        Err(error) => return Some(InsertSequenceError::TargetUnavailable(error)),
    };
    let steps = plan_insert_sequence(sequence_parts, separator, sentence_end);
    let mut pasted_parts = 0usize;
    let mut skipped_parts = 0usize;

    for (step_index, step) in steps.iter().enumerate() {
        match step {
            InsertStep::Skip { part_index } => {
                skipped_parts += 1;
                tracing::warn!(
                    context = log_prefix,
                    label = error_part_label,
                    part_index = part_index,
                    "Skipping part due to unavailable file payload"
                );
            }
            InsertStep::Paste { part, part_index } => {
                if let Err(error) = paste_sequence_part(
                    part,
                    app_handle,
                    target_application,
                    log_prefix,
                    error_part_label,
                    *part_index,
                )
                .await
                {
                    // Include context about how many parts were already
                    // pasted so the user understands the partial state.
                    let total_parts = steps.len();
                    return Some(if pasted_parts > 0 {
                        let msg = format!(
                            "{} ({} of {} parts pasted successfully before failure)",
                            error, pasted_parts, total_parts
                        );
                        match error {
                            InsertSequenceError::TargetUnavailable(_) => {
                                InsertSequenceError::TargetUnavailable(msg)
                            }
                            InsertSequenceError::PasteSimulation(_) => {
                                InsertSequenceError::PasteSimulation(msg)
                            }
                            InsertSequenceError::FocusDriftAbort(_) => {
                                InsertSequenceError::FocusDriftAbort(msg)
                            }
                            InsertSequenceError::ClipboardCopy(_) => {
                                InsertSequenceError::ClipboardCopy(msg)
                            }
                        }
                    } else {
                        error
                    });
                }
                pasted_parts += 1;

                if step_index + 1 < steps.len() {
                    let inter_part_delay_ms = if part.is_file() {
                        INTER_PART_FILE_DELAY_MS
                    } else {
                        INTER_PART_TEXT_DELAY_MS
                    };
                    tokio::time::sleep(tokio::time::Duration::from_millis(inter_part_delay_ms))
                        .await;
                }
            }
        }
    }

    if pasted_parts == 0 && skipped_parts > 0 {
        tracing::warn!(
            context = log_prefix,
            skipped = skipped_parts,
            "All parts were skipped due to unavailable file payloads"
        );
        return Some(InsertSequenceError::ClipboardCopy(format!(
            "All {} part(s) were skipped due to unavailable file payloads",
            skipped_parts
        )));
    } else if skipped_parts > 0 {
        tracing::info!(
            context = log_prefix,
            pasted = pasted_parts,
            skipped = skipped_parts,
            "Completed sequence with skipped parts"
        );
    }

    None
}

// ---------------------------------------------------------------------------
// Per-part focus verification (multi-part insert safety)
// ---------------------------------------------------------------------------

/// Poll [`has_target_application_focus`] until it returns `true` or the timeout
/// expires.
///
/// Used after [`ensure_focus_on_target_application`] to confirm that the
/// platform's asynchronous activation (macOS `activateWithOptions:`,
/// Windows `SetForegroundWindow`) has taken effect. The previous
/// implementation used a single fixed 50ms sleep which was too short for
/// macOS, where activation can take 100–200ms.
async fn poll_focus_confirmation(
    target_application: &ForegroundWindowInfo,
    timeout_ms: u64,
    poll_interval_ms: u64,
) -> bool {
    if timeout_ms == 0 {
        return has_target_application_focus(target_application);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));

    loop {
        if has_target_application_focus(target_application) {
            return true;
        }

        let remaining = timeout.saturating_sub(started_at.elapsed());
        if remaining.is_zero() {
            break;
        }
        tokio::time::sleep(std::cmp::min(poll, remaining)).await;
    }

    has_target_application_focus(target_application)
}

async fn paste_sequence_part<R: Runtime>(
    part: &InsertPart,
    _app_handle: &AppHandle<R>,
    target_application: &ForegroundWindowInfo,
    log_prefix: &str,
    error_part_label: &str,
    part_index: usize,
) -> Result<(), InsertSequenceError> {
    let part_is_file = part.is_file();
    let part_thresholds = get_insert_flow_thresholds(part_is_file);

    if let Err(error) = copy_insert_part_to_clipboard_with_mode(part) {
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

    let clipboard_ready = wait_for_insert_part_clipboard_ready(part, part_thresholds).await;
    if !clipboard_ready {
        tracing::warn!(
            context = log_prefix,
            part_index = part_index,
            "Clipboard readiness not fully confirmed"
        );
    }

    maybe_wait_for_focus_stability_for_part(
        target_application,
        part_is_file,
        part_thresholds,
        &format!(
            "{} Focus stability wait timed out for file part {}",
            log_prefix, part_index
        ),
        None,
    )
    .await;

    // Per-part focus verification: before pasting each part, verify focus is
    // still on the target application. If not, attempt to restore it.
    //
    // A main-window or Direct Insert target must carry a strong native
    // identity. If focus cannot be confirmed after restoring that exact
    // snapshot, abort rather than sending paste to whichever app happens to
    // be foreground.
    #[cfg(any(target_os = "macos", windows))]
    {
        let focus_on_target = has_target_application_focus(target_application);
        if !focus_on_target {
            tracing::warn!(
                context = log_prefix,
                part_index = part_index,
                "focus not on target application before paste, restoring"
            );
            if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
                tracing::warn!(
                    context = log_prefix,
                    part_index,
                    error = %error,
                    "Target application focus restore failed before paste"
                );
            }

            // macOS application activation is asynchronous, so poll for the
            // exact immutable target before sending the paste shortcut.
            let restored = poll_focus_confirmation(
                target_application,
                PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
                PER_PART_FOCUS_RESTORE_POLL_MS,
            )
            .await;

            if !restored {
                tracing::warn!(
                    context = log_prefix,
                    part_index = part_index,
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
        }
    }

    if let Err(error) = simulate_paste_for_app() {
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
