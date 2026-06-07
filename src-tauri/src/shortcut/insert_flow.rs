//! Insert-flow orchestrator — the central conductor that ties clipboard
//! operations, paste simulation, and focus management into a single
//! end-to-end sequence.
//!
//! The pipeline:
//! 1. [`plan_insert_sequence`] — pure planning: batch consecutive text parts,
//!    skip unavailable media.
//! 2. For each [`InsertStep`] in the plan: copy to clipboard, confirm it's
//!    ready, paste, apply inter-part delay.
//! 3. After the last part: restore focus to the previous foreground window.
//!
//! The public entry point is [`execute_insert_sequence`].

use crate::insert_session::{
    begin_insert_session, derive_focus_target, end_main_window_input_flow,
    ensure_insert_session_available, set_main_window_visibility, ForegroundWindowInfo,
    InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState,
};
use crate::shortcut::clipboard_ops::{
    copy_insert_part_to_clipboard_with_mode, wait_for_insert_part_clipboard_ready,
};
use crate::shortcut::foreground::{
    ensure_focus_on_previous_window, has_previous_window_focus, is_focus_confirmation_supported,
};
use crate::shortcut::paste::{simulate_alt_tab_internal, simulate_paste_for_app};
use crate::shortcut::types::{
    detect_skippable_media_payload_error, format_insert_sequence_part_error,
    get_insert_flow_thresholds, should_skip_insert_part_copy_error, ClipboardWriteMode,
    FocusPreparationOptions, FocusRestorePlan, InsertFlowKind, InsertFlowThresholds, InsertPart,
    INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS,
};
use tauri::{AppHandle, Manager};

// ---------------------------------------------------------------------------
// Insert sequence planning (pure logic, no IO)
// ---------------------------------------------------------------------------

/// A single step in the planned insert sequence.
///
/// The planner batches consecutive text parts into a single [`InsertStep::Paste`]
/// and replaces media parts whose payloads are unavailable with
/// [`InsertStep::Skip`]. The executor iterates over these steps, applying
/// inter-part delays between consecutive [`InsertStep::Paste`] steps.
#[derive(Debug, PartialEq)]
pub(crate) enum InsertStep {
    /// Paste this part (may be a merged-text part or a media part).
    Paste {
        part: InsertPart,
        /// 1-based index of the first original part this step covers.
        part_index: usize,
    },
    /// Skip this part because its media payload is unavailable.
    Skip {
        /// 1-based index of the skipped part.
        part_index: usize,
    },
}

/// Pure-function planner for [`execute_insert_sequence`].
///
/// Walks `sequence_parts` and produces an ordered list of [`InsertStep`]
/// values that describe what the executor should do:
///
/// - Consecutive `InsertPart::Text` parts are merged into a single
///   `InsertStep::Paste` whose `part` is the joined text (via
///   [`crate::pi_trigger::join_combo_text_parts`]).
/// - Media parts whose payloads are unavailable (as determined by
///   [`detect_skippable_media_payload_error`] and
///   [`should_skip_insert_part_copy_error`]) become `InsertStep::Skip`.
/// - All other parts become `InsertStep::Paste`.
///
/// This function has no side effects and is fully unit-testable.
pub(crate) fn plan_insert_sequence(
    sequence_parts: &[InsertPart],
    auto_append_space: bool,
) -> Vec<InsertStep> {
    let mut steps: Vec<InsertStep> = Vec::new();
    let mut pending_text_parts: Vec<String> = Vec::new();
    let mut pending_text_start_index: Option<usize> = None;

    let flush_pending_text = |steps: &mut Vec<InsertStep>,
                              pending_text_parts: &mut Vec<String>,
                              pending_text_start_index: &mut Option<usize>,
                              auto_append_space: bool| {
        if pending_text_parts.is_empty() {
            return;
        }
        let flush_index = pending_text_start_index.unwrap_or(0);
        let merged = crate::pi_trigger::join_combo_text_parts(pending_text_parts, auto_append_space);
        steps.push(InsertStep::Paste {
            part: InsertPart::Text(merged),
            part_index: flush_index,
        });
        pending_text_parts.clear();
        *pending_text_start_index = None;
    };

    for (index, part) in sequence_parts.iter().enumerate() {
        let part_index = index + 1;

        if let InsertPart::Text(text) = part {
            if pending_text_start_index.is_none() {
                pending_text_start_index = Some(part_index);
            }
            pending_text_parts.push(text.clone());
            continue;
        }

        if let Some(error) = detect_skippable_media_payload_error(part) {
            if should_skip_insert_part_copy_error(part, &error) {
                flush_pending_text(
                    &mut steps,
                    &mut pending_text_parts,
                    &mut pending_text_start_index,
                    auto_append_space,
                );
                steps.push(InsertStep::Skip { part_index });
                continue;
            }
        }

        flush_pending_text(
            &mut steps,
            &mut pending_text_parts,
            &mut pending_text_start_index,
            auto_append_space,
        );
        steps.push(InsertStep::Paste {
            part: part.clone(),
            part_index,
        });
    }

    flush_pending_text(
        &mut steps,
        &mut pending_text_parts,
        &mut pending_text_start_index,
        auto_append_space,
    );

    steps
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
        eprintln!(
            "{} Failed to disable always-on-top before window transition: {}",
            log_prefix, e
        );
    }

    match behavior_mode {
        crate::window::WindowBehaviorMode::AlwaysOnTop => {
            eprintln!(
                "{} Always-on-top mode: temporarily hiding to switch focus",
                log_prefix
            );
            window
                .hide()
                .map_err(|e| format!("Failed to hide window: {}", e))?;
            eprintln!("{} Window hidden", log_prefix);
        }
        crate::window::WindowBehaviorMode::Normal => {
            window
                .minimize()
                .map_err(|e| format!("Failed to minimize window: {}", e))?;
            eprintln!("{} Window minimized to taskbar", log_prefix);
        }
        crate::window::WindowBehaviorMode::Minimize => {
            window
                .hide()
                .map_err(|e| format!("Failed to hide window: {}", e))?;
            eprintln!("{} Window hidden to tray", log_prefix);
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
    ) -> Result<(Self, std::time::Instant), String> {
        let (behavior_mode, window) = resolve_insert_window_context(app_handle, log_prefix)?;
        let window_action_started_at = std::time::Instant::now();

        apply_pre_insert_window_transition(&window, &behavior_mode, state, log_prefix)?;
        log_stage_timing(log_prefix, "window_action", window_action_started_at);

        Ok((
            Self {
                behavior_mode,
                window,
            },
            window_action_started_at,
        ))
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

/// Result of [`prepare_main_window_insert`]: holds the window session, focus
/// confirmation status, and timing instrumentation for the window-action and
/// focus-restore stages.
pub(crate) struct PreparedMainWindowInsert {
    pub window_session: InsertWindowSession,
    pub focus_confirm_supported: bool,
    pub window_action_started_at: std::time::Instant,
    pub focus_restore_started_at: std::time::Instant,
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
    ensure_insert_session_available(state, InsertSessionOwner::MainWindow)?;
    begin_insert_session(state, InsertSessionOwner::MainWindow, target)?;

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
/// Derives the focus target from the previous window info (if any) and
/// delegates to [`InsertSessionGuard::new`].
pub(crate) fn begin_main_window_insert_guard<'a>(
    state: &'a ShortcutGlobalState,
    previous_window: &Option<ForegroundWindowInfo>,
) -> Result<InsertSessionGuard<'a>, String> {
    InsertSessionGuard::new(
        state,
        InsertSessionOwner::MainWindow,
        previous_window.as_ref().and_then(derive_focus_target),
    )
}

/// Full preparation for a main-window insert: hide/minimize the window, then
/// prepare focus on the previous application window.
///
/// Returns a [`PreparedMainWindowInsert`] containing the window session,
/// focus-confirmation status, and timing data.
pub(crate) async fn prepare_main_window_insert(
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    flow_kind: InsertFlowKind,
    has_file_payload: bool,
    log_prefix: &str,
    focus_options: FocusPreparationOptions<'_>,
) -> Result<PreparedMainWindowInsert, String> {
    let (window_session, window_action_started_at) =
        InsertWindowSession::begin(app_handle, state, log_prefix)?;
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

    Ok(PreparedMainWindowInsert {
        window_session,
        focus_confirm_supported,
        window_action_started_at,
        focus_restore_started_at,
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

    eprintln!(
        "{} Showing window for AlwaysOnTop mode (focus stays on target app)",
        log_prefix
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
                    HWND_TOPMOST,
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
            eprintln!(
                "{} Failed to set always-on-top during post-paste restore: {}",
                log_prefix, e
            );
        }
    }

    if let Ok(mut guard) = state
        .is_window_visible
        .lock()
        .map_err(|e| format!("Failed to lock is_window_visible: {}", e))
    {
        *guard = true;
    }

    eprintln!("{} Window kept visible with always-on-top", log_prefix);
}

fn resolve_insert_window_context(
    app_handle: &AppHandle,
    log_prefix: &str,
) -> Result<(crate::window::WindowBehaviorMode, tauri::WebviewWindow), String> {
    let window_state = app_handle.state::<crate::window::WindowState>();
    let behavior_mode = window_state
        .behavior_mode
        .lock()
        .map_err(|e| format!("Failed to lock window state: {}", e))?
        .clone();
    eprintln!("{} Behavior mode: {:?}", log_prefix, behavior_mode);

    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;

    Ok((behavior_mode, window))
}

/// Determine the focus-restore plan based on insert flow kind, window behavior
/// mode, and whether the payload includes a file.
///
/// - **Single insert**: no transition wait, no focus restore after transition,
///   but optionally restores focus for file payloads.
/// - **Combo + AlwaysOnTop**: waits after hiding, restores focus, waits for
///   stabilization, then optionally restores focus for file payloads.
/// - **Combo + other modes**: waits after transition without immediate focus
///   restore, optionally restores focus for file payloads.
pub(crate) fn build_focus_restore_plan(
    flow_kind: InsertFlowKind,
    behavior_mode: &crate::window::WindowBehaviorMode,
    has_file_payload: bool,
) -> FocusRestorePlan {
    match flow_kind {
        InsertFlowKind::Single => FocusRestorePlan {
            transition_wait_ms: 0,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
        InsertFlowKind::Combo
            if matches!(
                behavior_mode,
                crate::window::WindowBehaviorMode::AlwaysOnTop
            ) =>
        {
            FocusRestorePlan {
                transition_wait_ms: crate::shortcut::types::COMBO_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: crate::shortcut::types::COMBO_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: has_file_payload,
            }
        }
        InsertFlowKind::Combo => FocusRestorePlan {
            transition_wait_ms: crate::shortcut::types::COMBO_TRANSITION_WAIT_MS,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
    }
}

async fn wait_for_focus_stability(
    state: &ShortcutGlobalState,
    timeout_ms: u64,
    poll_interval_ms: u64,
) -> bool {
    if timeout_ms == 0 {
        return true;
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
    let mut consecutive_hits = 0usize;

    while started_at.elapsed() < timeout {
        if has_previous_window_focus(state) {
            consecutive_hits += 1;
            if consecutive_hits >= 2 {
                return true;
            }
        } else {
            consecutive_hits = 0;
        }
        tokio::time::sleep(poll).await;
    }

    false
}

/// Log the elapsed time of an insert-flow stage to stderr.
pub(crate) fn log_stage_timing(log_prefix: &str, stage_name: &str, started_at: std::time::Instant) {
    eprintln!(
        "{} Stage timing: {}_ms={}",
        log_prefix,
        stage_name,
        started_at.elapsed().as_millis()
    );
}

async fn ensure_focus_on_previous_window_with_retry(
    state: &ShortcutGlobalState,
    log_prefix: &str,
    focus_timeout_ms: u64,
    poll_interval_ms: u64,
    allow_alt_tab_fallback: bool,
) -> bool {
    if focus_timeout_ms == 0 {
        return has_previous_window_focus(state);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(focus_timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
    let mut attempt = 0usize;
    let mut alt_tab_attempted = false;

    while started_at.elapsed() < timeout {
        if has_previous_window_focus(state) {
            if attempt > 1 {
                eprintln!(
                    "{} Previous window focus confirmed after {} attempts",
                    log_prefix, attempt
                );
            }
            return true;
        }

        attempt += 1;

        if attempt > 2 {
            ensure_focus_on_previous_window(state, log_prefix);
        }

        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        if allow_alt_tab_fallback && !alt_tab_attempted && elapsed_ms >= (focus_timeout_ms / 2) {
            eprintln!(
                "{} Previous window focus still missing, trying Alt+Tab fallback",
                log_prefix
            );
            if let Err(error) = simulate_alt_tab_internal() {
                eprintln!("{} Alt+Tab fallback failed: {}", log_prefix, error);
            }
            alt_tab_attempted = true;
        }

        let remaining = timeout.saturating_sub(started_at.elapsed());
        if remaining.is_zero() {
            break;
        }
        tokio::time::sleep(std::cmp::min(poll, remaining)).await;
    }

    if !has_previous_window_focus(state) {
        eprintln!(
            "{} Warning: previous window focus not confirmed before paste",
            log_prefix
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
        ensure_focus_on_previous_window_with_retry(
            state,
            log_prefix,
            thresholds.focus_confirm_timeout_ms,
            thresholds.focus_poll_interval_ms,
            allow_alt_tab_fallback,
        )
        .await
    } else {
        if let Some(message) = unsupported_focus_log {
            eprintln!("{}", message);
        }
        tokio::time::sleep(tokio::time::Duration::from_millis(
            thresholds.focus_unconfirmable_wait_ms,
        ))
        .await;
        true
    };

    if !focus_ready {
        eprintln!("{}", unconfirmed_focus_log);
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

    if plan.restore_focus_after_transition {
        ensure_focus_on_previous_window(state, log_prefix);
    }

    if plan.post_restore_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(
            plan.post_restore_wait_ms,
        ))
        .await;
    }

    if plan.restore_focus_for_file_payload {
        ensure_focus_on_previous_window(state, log_prefix);
    }

    let (focus_confirm_supported, _focus_ready) = ensure_focus_ready_for_insert(
        state,
        log_prefix,
        thresholds,
        allow_alt_tab_fallback,
        unsupported_focus_log,
        unconfirmed_focus_log,
    )
    .await;

    if let Some(stability_timeout_log) = stability_timeout_log {
        maybe_wait_for_focus_stability_for_part(
            state,
            focus_confirm_supported,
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

    focus_confirm_supported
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
    let stable = wait_for_focus_stability(
        state,
        thresholds.image_focus_stability_timeout_ms,
        thresholds.focus_poll_interval_ms,
    )
    .await;
    if !stable {
        eprintln!("{}", timeout_log);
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
/// Returns `None` on success, or `Some(error_message)` if a clipboard or paste
/// operation fails.
pub async fn execute_insert_sequence(
    sequence_parts: &[InsertPart],
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    log_prefix: &str,
    error_part_label: &str,
    focus_confirm_supported: bool,
    auto_append_space: bool,
) -> Option<String> {
    let steps = plan_insert_sequence(sequence_parts, auto_append_space);
    let mut pasted_parts = 0usize;
    let mut skipped_parts = 0usize;

    for (step_index, step) in steps.iter().enumerate() {
        match step {
            InsertStep::Skip { part_index } => {
                skipped_parts += 1;
                eprintln!(
                    "{} Skipping {} {} due to unavailable media payload",
                    log_prefix, error_part_label, part_index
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
                    return Some(error);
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
        eprintln!(
            "{} All {} parts were skipped due to unavailable media payloads",
            log_prefix, skipped_parts
        );
    } else if skipped_parts > 0 {
        eprintln!(
            "{} Completed sequence with {} pasted and {} skipped part(s)",
            log_prefix, pasted_parts, skipped_parts
        );
    }

    None
}

async fn paste_sequence_part(
    part: &InsertPart,
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    log_prefix: &str,
    error_part_label: &str,
    part_index: usize,
    focus_confirm_supported: bool,
) -> Result<(), String> {
    let part_is_file = part.is_file();
    let part_thresholds = get_insert_flow_thresholds(part_is_file);

    let clipboard_mode = match copy_insert_part_to_clipboard_with_mode(part) {
        Ok(mode) => mode,
        Err(error) => {
            return Err(format_insert_sequence_part_error(
                "copy",
                error_part_label,
                part_index,
                &error,
            ));
        }
    };

    let clipboard_strategy = match clipboard_mode {
        ClipboardWriteMode::Text => "text clipboard",
        ClipboardWriteMode::ImageData => "image clipboard",
        ClipboardWriteMode::FileList => "file-list clipboard",
    };
    eprintln!(
        "{} Clipboard payload strategy for part {}: {}",
        log_prefix, part_index, clipboard_strategy
    );

    let clipboard_ready = wait_for_insert_part_clipboard_ready(
        part,
        clipboard_mode.uses_file_list_readiness(),
        part_thresholds,
    )
    .await;
    if !clipboard_ready {
        eprintln!(
            "{} Clipboard readiness not fully confirmed for part {}",
            log_prefix, part_index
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

    // On macOS, simulate_paste_for_app uses osascript to send Cmd+V to the
    // "current frontmost application". If focus has shifted away from the
    // target application (e.g. due to the template values popup bringing the
    // Press Insert window to the foreground), the paste would go to the wrong
    // application. Force focus back to the target before pasting.
    #[cfg(target_os = "macos")]
    {
        if !has_previous_window_focus(state) {
            eprintln!(
                "{} macOS: focus not on target window before paste part {}, restoring focus",
                log_prefix, part_index
            );
            ensure_focus_on_previous_window(state, log_prefix);
            // Allow a brief moment for the target application to become active
            tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;
        }
    }

    if let Err(error) = simulate_paste_for_app(app_handle) {
        return Err(format_insert_sequence_part_error(
            "paste",
            error_part_label,
            part_index,
            &error.to_string(),
        ));
    }

    Ok(())
}
