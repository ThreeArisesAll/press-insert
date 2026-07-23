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
use crate::shortcut::capture_target_application;
use crate::shortcut::clipboard_ops::{
    copy_insert_part_to_clipboard_with_mode, wait_for_insert_part_clipboard_ready,
};
use crate::shortcut::foreground::{
    ensure_focus_on_target_application, has_target_application_focus,
    is_focus_confirmation_supported,
};
use crate::shortcut::paste::{simulate_alt_tab_internal, simulate_paste_for_app};
use crate::shortcut::types::{
    build_focus_restore_plan, format_insert_sequence_part_error, get_insert_flow_thresholds,
    ClipboardWriteMode, FocusPreparationOptions, FocusRestorePlan, InsertFlowKind,
    InsertFlowThresholds, InsertPart, INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS,
    PER_PART_FOCUS_RESTORE_POLL_MS, PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
};
use crate::ErrorContext;
use tauri::{AppHandle, Manager, Runtime};

/// Typed error from `execute_insert_sequence`.
#[derive(Debug)]
pub enum InsertSequenceError {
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
            Self::PasteSimulation(msg) | Self::FocusDriftAbort(msg) | Self::ClipboardCopy(msg) => {
                f.write_str(msg)
            }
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
}

/// Result of [`prepare_main_window_insert`]: holds the window session and
/// focus-confirmation status.
pub(crate) struct PreparedMainWindowInsert {
    pub window_session: InsertWindowSession,
    pub focus_confirm_supported: bool,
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
/// Returns a [`PreparedMainWindowInsert`] containing the window session and
/// focus-confirmation status.
pub(crate) async fn prepare_main_window_insert(
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    flow_kind: InsertFlowKind,
    has_file_payload: bool,
    log_prefix: &str,
    focus_options: FocusPreparationOptions<'_>,
) -> Result<PreparedMainWindowInsert, String> {
    let window_session = InsertWindowSession::begin(app_handle, state, log_prefix)?;
    let focus_restore_plan =
        build_focus_restore_plan(flow_kind, window_session.behavior_mode(), has_file_payload);
    let focus_restore_started_at = std::time::Instant::now();
    let focus_confirm_supported = prepare_focus_for_insert(
        state,
        log_prefix,
        focus_restore_plan,
        get_insert_flow_thresholds(has_file_payload),
        has_file_payload,
        focus_options.unsupported_focus_log,
        focus_options.unconfirmed_focus_log,
        focus_options.stability_timeout_log,
        focus_options.focus_stage_name,
    )
    .await;
    log_stage_timing(log_prefix, "focus_restore", focus_restore_started_at);

    Ok(PreparedMainWindowInsert {
        window_session,
        focus_confirm_supported,
    })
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
    state: &ShortcutGlobalState,
    log_prefix: &str,
    focus_timeout_ms: u64,
    poll_interval_ms: u64,
    allow_alt_tab_fallback: bool,
) -> bool {
    if focus_timeout_ms == 0 {
        return has_target_application_focus(state);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(focus_timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
    let mut attempt = 0usize;
    let mut alt_tab_attempted = false;

    while started_at.elapsed() < timeout {
        if has_target_application_focus(state) {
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
            ensure_focus_on_target_application(state, log_prefix);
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

    if !has_target_application_focus(state) {
        tracing::warn!(
            context = log_prefix,
            "Target application focus not confirmed before paste"
        );
        return false;
    }

    true
}

async fn ensure_focus_ready_for_insert(
    state: &ShortcutGlobalState,
    log_prefix: &str,
    thresholds: InsertFlowThresholds,
    allow_alt_tab_fallback: bool,
    unsupported_focus_log: Option<&str>,
    unconfirmed_focus_log: &str,
) -> (bool, bool) {
    let focus_confirm_supported = is_focus_confirmation_supported(state);
    let focus_ready = if focus_confirm_supported {
        ensure_focus_on_target_application_with_retry(
            state,
            log_prefix,
            thresholds.focus_confirm_timeout_ms,
            thresholds.focus_poll_interval_ms,
            allow_alt_tab_fallback,
        )
        .await
    } else {
        if let Some(message) = unsupported_focus_log {
            tracing::warn!(context = log_prefix, "{}", message);
        }
        tokio::time::sleep(tokio::time::Duration::from_millis(
            thresholds.focus_unconfirmable_wait_ms,
        ))
        .await;
        true
    };

    if !focus_ready {
        tracing::warn!(context = log_prefix, "{}", unconfirmed_focus_log);
    }

    (focus_confirm_supported, focus_ready)
}

async fn prepare_focus_for_insert(
    state: &ShortcutGlobalState,
    log_prefix: &str,
    plan: FocusRestorePlan,
    thresholds: InsertFlowThresholds,
    allow_alt_tab_fallback: bool,
    unsupported_focus_log: Option<&str>,
    unconfirmed_focus_log: &str,
    stability_timeout_log: Option<&str>,
    focus_stage_name: Option<&str>,
) -> bool {
    let focus_stage_started_at = focus_stage_name.map(|_| std::time::Instant::now());

    if plan.transition_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(plan.transition_wait_ms)).await;
    }

    // Re-capture the current foreground window as target_application.
    //
    // The PressInsert window was just hidden/minimized by
    // `InsertWindowSession::begin`. The OS has now brought the previously
    // active application to the foreground — this is the correct paste
    // target. However, `target_application` may be:
    // - **Stale**: the user switched apps after PressInsert was shown, so
    //   the stored target no longer reflects the app they want to paste into.
    // - **None**: the app started with the window visible and no target was
    //   ever captured.
    //
    // Re-capturing here ensures `target_application` always points to the app
    // that is actually frontmost after the window is hidden. The subsequent
    // `ensure_focus_on_target_application` and `has_target_application_focus`
    // calls then operate on the correct target.
    //
    // `capture_target_application` uses `update_target_application_from_observed`
    // which preserves an existing target if the observed foreground is the
    // PressInsert app itself (shouldn't happen here since we just hid it),
    // and only overwrites with an external window.
    capture_target_application(state, log_prefix);

    if plan.restore_focus_after_transition {
        ensure_focus_on_target_application(state, log_prefix);
    }

    if plan.post_restore_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(
            plan.post_restore_wait_ms,
        ))
        .await;
    }

    if plan.restore_focus_for_file_payload {
        ensure_focus_on_target_application(state, log_prefix);
    }

    let (focus_confirm_supported, focus_ready) = ensure_focus_ready_for_insert(
        state,
        log_prefix,
        thresholds,
        allow_alt_tab_fallback,
        unsupported_focus_log,
        unconfirmed_focus_log,
    )
    .await;

    // Combine confirmation support with actual readiness.
    //
    // `focus_confirm_supported` indicates the platform CAN verify focus, and
    // `focus_ready` indicates whether focus was actually confirmed within the
    // timeout. If focus was NOT confirmed (e.g., `activateWithOptions:` on
    // macOS didn't take effect within the timeout), we must propagate this to
    // the per-part check so it uses the lenient (optimistic) path instead of
    // aborting.
    //
    // Previously, `focus_ready` was discarded (`_focus_ready`), which caused
    // the per-part check in `paste_sequence_part` to use strict mode even when
    // focus was never confirmed — leading to false-positive aborts on
    // alternative trigger paths (middle-click, Enter, context menu) where the
    // PressInsert window was frontmost and `activateWithOptions:` needed more
    // time to bring the target app to the foreground.
    let effective_focus_confirmed = focus_confirm_supported && focus_ready;

    if let Some(stability_timeout_log) = stability_timeout_log {
        maybe_wait_for_focus_stability_for_part(
            state,
            effective_focus_confirmed,
            plan.restore_focus_for_file_payload,
            thresholds,
            stability_timeout_log,
            focus_stage_name.map(|_| log_prefix),
        )
        .await;
    }

    if let (Some(stage_name), Some(started_at)) = (focus_stage_name, focus_stage_started_at) {
        log_stage_timing(log_prefix, stage_name, started_at);
    }

    effective_focus_confirmed
}

async fn maybe_wait_for_focus_stability_for_part(
    state: &ShortcutGlobalState,
    focus_confirm_supported: bool,
    is_file_part: bool,
    thresholds: InsertFlowThresholds,
    timeout_log: &str,
    stage_log_prefix: Option<&str>,
) {
    if !(is_file_part && focus_confirm_supported) {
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
                if has_target_application_focus(state) {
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
/// The caller **must** ensure that `state.target_application` is populated with
/// the intended paste target before invoking this function. Each paste step
/// performs a per-part focus check via [`has_target_application_focus`]; if focus
/// has drifted away from the target (e.g. the user Alt-Tabbed during the
/// inter-part delay), [`ensure_focus_on_target_application`] is called to restore
/// it.
///
/// The per-part check behavior depends on `focus_confirm_supported`:
/// - **`true`** (the platform can reliably identify the foreground window):
///   If focus cannot be restored after a bounded retry, the paste is **aborted**
///   to prevent content from being injected into the wrong window.
/// - **`false`** (the platform cannot derive a strong window identity): The
///   paste **proceeds optimistically** after a best-effort restore attempt,
///   because `has_target_application_focus` may return false due to identity
///   limitations rather than an actual focus mismatch. On macOS, the paste
///   mechanism (CGEvent Cmd+V) targets the frontmost application regardless.
///
/// Returns `None` on success, or `Some(error_message)` if a clipboard or paste
/// operation fails.
pub async fn execute_insert_sequence<R: Runtime>(
    sequence_parts: &[InsertPart],
    app_handle: &AppHandle<R>,
    state: &ShortcutGlobalState,
    log_prefix: &str,
    error_part_label: &str,
    focus_confirm_supported: bool,
    separator: &str,
    sentence_end: &str,
) -> Option<InsertSequenceError> {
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
                    state,
                    log_prefix,
                    error_part_label,
                    *part_index,
                    focus_confirm_supported,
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
    state: &ShortcutGlobalState,
    timeout_ms: u64,
    poll_interval_ms: u64,
) -> bool {
    if timeout_ms == 0 {
        return has_target_application_focus(state);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));

    loop {
        if has_target_application_focus(state) {
            return true;
        }

        let remaining = timeout.saturating_sub(started_at.elapsed());
        if remaining.is_zero() {
            break;
        }
        tokio::time::sleep(std::cmp::min(poll, remaining)).await;
    }

    has_target_application_focus(state)
}

async fn paste_sequence_part<R: Runtime>(
    part: &InsertPart,
    _app_handle: &AppHandle<R>,
    state: &ShortcutGlobalState,
    log_prefix: &str,
    error_part_label: &str,
    part_index: usize,
    focus_confirm_supported: bool,
) -> Result<(), InsertSequenceError> {
    let part_is_file = part.is_file();
    let part_thresholds = get_insert_flow_thresholds(part_is_file);

    let clipboard_mode = match copy_insert_part_to_clipboard_with_mode(part) {
        Ok(mode) => mode,
        Err(error) => {
            return Err(InsertSequenceError::ClipboardCopy(
                format_insert_sequence_part_error("copy", error_part_label, part_index, &error),
            ));
        }
    };

    let clipboard_strategy = match clipboard_mode {
        ClipboardWriteMode::Text => "text clipboard",
        ClipboardWriteMode::FileList => "file-list clipboard",
    };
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
        state,
        focus_confirm_supported,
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
    // **When `focus_confirm_supported` is true**: the preparation phase was
    // able to confirm focus, so we can reliably detect drift and abort if
    // restoration fails — preventing content leakage into the wrong window.
    //
    // **When `focus_confirm_supported` is false**: the preparation phase could
    // NOT confirm focus and proceeded optimistically (see
    // `ensure_focus_ready_for_insert`). The per-part check must respect that
    // decision — attempt a best-effort restore but do NOT abort, because:
    //
    // 1. `has_target_application_focus` may return false simply because the
    //    platform can't derive a strong identity for the current foreground
    //    (the same reason `is_focus_confirmation_supported` returned false),
    //    not because the target app isn't frontmost.
    // 2. On macOS, the paste mechanism (CGEvent Cmd+V) targets the frontmost
    //    application — if we can't confirm identity, the paste still goes to
    //    whatever is frontmost, which is usually correct.
    // 3. Aborting leaves content stranded in the clipboard with no way to
    //    complete the multi-part sequence, which is worse than a misdirected
    //    paste (the user can undo).
    //
    // This aligns with the documented design intent in `execute_insert_sequence`:
    // "On macOS, the paste proceeds optimistically after a restore attempt
    // because the paste mechanism targets the frontmost application."
    #[cfg(any(target_os = "macos", windows))]
    {
        let focus_on_target = has_target_application_focus(state);
        if !focus_on_target {
            tracing::warn!(
                context = log_prefix,
                part_index = part_index,
                focus_confirm_supported,
                "focus not on target application before paste, restoring"
            );
            ensure_focus_on_target_application(state, log_prefix);

            if focus_confirm_supported {
                // Focus confirmation is supported — poll to verify the
                // restore took effect. Abort only if we can positively
                // confirm the target app is NOT frontmost after a bounded
                // retry. macOS `activateWithOptions:` is asynchronous, so the
                // poll gives it time to complete.
                let restored = poll_focus_confirmation(
                    state,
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
            } else {
                // Focus confirmation is NOT supported — the preparation phase
                // already decided to proceed optimistically. Attempt a
                // best-effort restore (already done above) and continue
                // without aborting. A brief sleep gives the activation
                // request time to take effect.
                tokio::time::sleep(tokio::time::Duration::from_millis(
                    PER_PART_FOCUS_RESTORE_POLL_MS,
                ))
                .await;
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
