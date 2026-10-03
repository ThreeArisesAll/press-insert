//! Insert-flow orchestrator — the central conductor that ties clipboard
//! operations, paste simulation, and focus management into a single
//! end-to-end sequence.
//!
//! The pipeline:
//! 1. [`crate::shortcut::insert_plan::create_insert_plan`] — pure planning.
//! 2. For each planned part: validate execution-time availability, copy
//!    to clipboard, confirm it's ready, paste, apply inter-part delay.
//! 3. Finalize the caller lifecycle, apply the restore delay, and restore the
//!    original clipboard contents.
//!
//! The subsystem entry point is [`execute_insert_transaction`].

use super::insert_plan::create_insert_plan;
use crate::insert_session::{
    begin_main_window_input_flow, commit_main_window_input_flow, end_main_window_input_flow,
    rollback_main_window_input_flow, ForegroundWindowInfo, ShortcutGlobalState,
};
use crate::shortcut::clipboard_ops::{
    wait_for_insert_part_clipboard_ready, ClipboardBackend, ClipboardMonitoringPauseGuard,
    NativeClipboardBackend,
};
use crate::shortcut::foreground::{
    ensure_focus_on_target_application, has_target_application_focus, InsertTarget,
    TARGET_APPLICATION_FOCUS_FAILED_MESSAGE,
};
use crate::shortcut::paste::{simulate_alt_tab_internal, simulate_paste_internal};
use crate::shortcut::types::{
    build_focus_restore_plan, detect_skippable_file_payload_error,
    format_insert_sequence_part_error, get_insert_flow_thresholds,
    should_skip_insert_part_copy_error, FocusRestorePlan, InsertFlowThresholds, InsertPart,
    PasteHotkeyMode, INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS,
    PER_PART_FOCUS_RESTORE_POLL_MS, PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
};
use crate::ErrorContext;
use tauri::{AppHandle, Manager, Runtime};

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
        maybe_wait_for_focus_stability_for_part(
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
        #[cfg(any(target_os = "macos", windows))]
        {
            if has_target_application_focus(target_application) {
                return true;
            }

            tracing::warn!(
                context = log_prefix,
                part_index,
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

            poll_focus_confirmation(
                target_application,
                PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
                PER_PART_FOCUS_RESTORE_POLL_MS,
            )
            .await
        }

        #[cfg(not(any(target_os = "macos", windows)))]
        {
            let _ = (target_application, log_prefix, part_index);
            true
        }
    }

    fn simulate_paste(&mut self, mode: PasteHotkeyMode) -> Result<(), String> {
        simulate_paste_internal(mode)
    }

    async fn delay(&mut self, delay_ms: u64) {
        tokio::time::sleep(tokio::time::Duration::from_millis(delay_ms)).await;
    }
}

// ---------------------------------------------------------------------------
// Window transition helpers
// ---------------------------------------------------------------------------

/// Transition the main window out of the way before an insert operation.
///
/// Disables always-on-top, then hides or minimizes the window depending on
/// the current [`WindowBehaviorMode`].
pub(crate) fn apply_pre_insert_window_transition(
    window: &tauri::WebviewWindow,
    behavior_mode: &crate::window::WindowBehaviorMode,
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

    Ok(())
}

/// Window transition owned by the main-window insert lifecycle.
///
/// On [`InsertWindowSession::begin`] the main window is hidden/minimized
/// according to the current behavior mode. On
/// [`InsertWindowSession::restore_if_needed`] the window is restored to its
/// previous state (only for always-on-top mode).
struct InsertWindowSession {
    behavior_mode: crate::window::WindowBehaviorMode,
    window: tauri::WebviewWindow,
}

impl InsertWindowSession {
    pub(crate) fn begin(app_handle: &AppHandle, log_prefix: &str) -> Result<Self, String> {
        let (behavior_mode, window) = resolve_insert_window_context(app_handle, log_prefix)?;
        let window_action_started_at = std::time::Instant::now();

        let session = Self {
            behavior_mode,
            window,
        };
        if let Err(error) =
            apply_pre_insert_window_transition(&session.window, &session.behavior_mode, log_prefix)
        {
            session.restore_after_abort(log_prefix);
            return Err(error);
        }
        log_stage_timing(log_prefix, "window_action", window_action_started_at);

        Ok(session)
    }

    pub(crate) fn behavior_mode(&self) -> &crate::window::WindowBehaviorMode {
        &self.behavior_mode
    }

    pub(crate) async fn restore_if_needed(
        &self,
        app_handle: &AppHandle,
        post_paste_restore_delay_ms: u64,
        log_prefix: &str,
    ) {
        restore_post_insert_window_if_needed(
            app_handle,
            &self.window,
            &self.behavior_mode,
            post_paste_restore_delay_ms,
            log_prefix,
        )
        .await;
    }

    fn restore_after_abort(&self, log_prefix: &str) {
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
    }
}

/// Activate the main-window insert flow.
///
/// Ensures an insert session is available, begins the session, calls
/// `activate_window`, and rolls back the insert session if activation fails.
pub(crate) fn activate_main_window_input_flow<F>(
    state: &ShortcutGlobalState,
    activate_window: F,
) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String>,
{
    // Atomic check-and-set closes the TOCTOU window left by a separate
    // availability check and session write.
    let flow = begin_main_window_input_flow(state)?;

    if let Err(error) = activate_window() {
        let _ = rollback_main_window_input_flow(state, flow);
        return Err(error);
    }

    commit_main_window_input_flow(state, flow)?;
    Ok(())
}

/// Full preparation for a main-window insert: hide/minimize the window, then
/// prepare focus on the previous application window.
///
/// Returns the window session needed for post-insert restoration.
async fn prepare_main_window_insert(
    app_handle: &AppHandle,
    target_application: &ForegroundWindowInfo,
    has_file_payload: bool,
    log_prefix: &str,
) -> Result<InsertWindowSession, String> {
    let window_session = InsertWindowSession::begin(app_handle, log_prefix)?;
    let transition_complete = match window_session.behavior_mode() {
        crate::window::WindowBehaviorMode::Normal => window_session.window.is_minimized(),
        crate::window::WindowBehaviorMode::Minimize
        | crate::window::WindowBehaviorMode::AlwaysOnTop => {
            window_session.window.is_visible().map(|visible| !visible)
        }
    };
    let transition_error = match transition_complete {
        Ok(true) => None,
        Ok(false) => Some("Main window did not hide or minimize before insert".to_string()),
        Err(error) => Some(format!("Failed to confirm main window transition: {error}")),
    };
    if let Some(error) = transition_error {
        window_session.restore_after_abort(log_prefix);
        return Err(error);
    }
    let focus_restore_plan =
        build_focus_restore_plan(window_session.behavior_mode(), has_file_payload);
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
        window_session.restore_after_abort(log_prefix);
        return Err(error);
    }

    Ok(window_session)
}

async fn restore_post_insert_window_if_needed(
    _app_handle: &AppHandle,
    window: &tauri::WebviewWindow,
    behavior_mode: &crate::window::WindowBehaviorMode,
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

struct MainWindowInsertLifecycle<'a> {
    app_handle: &'a AppHandle,
    state: &'a ShortcutGlobalState,
    target_application: &'a ForegroundWindowInfo,
    has_file_payload: bool,
    log_prefix: &'a str,
    window_session: Option<InsertWindowSession>,
}

impl InsertExecutionLifecycle for MainWindowInsertLifecycle<'_> {
    async fn prepare(&mut self) -> Result<(), InsertSequenceError> {
        let _transition = self.state.lock_main_window_transition().await;
        let session = prepare_main_window_insert(
            self.app_handle,
            self.target_application,
            self.has_file_payload,
            self.log_prefix,
        )
        .await
        .map_err(InsertSequenceError::TargetUnavailable)?;

        // The execution lease remains held after the window reservation ends.
        if let Err(error) = end_main_window_input_flow(self.state) {
            session.restore_after_abort(self.log_prefix);
            return Err(InsertSequenceError::TargetUnavailable(error));
        }
        self.window_session = Some(session);
        Ok(())
    }

    async fn finalize(self, post_paste_restore_delay_ms: u64) {
        if let Some(session) = self.window_session {
            session
                .restore_if_needed(
                    self.app_handle,
                    post_paste_restore_delay_ms,
                    self.log_prefix,
                )
                .await;
        }
    }
}

/// Acquire clipboard resources before changing the main window, then keep
/// its preparation, reservation update, and restoration in this transaction.
pub(crate) async fn execute_main_window_insert_transaction(
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    request: InsertTransactionRequest<'_>,
) -> Result<(), InsertTransactionError> {
    let lifecycle = MainWindowInsertLifecycle {
        app_handle,
        state,
        target_application: request.target.application(),
        has_file_payload: request.sequence_parts.iter().any(InsertPart::is_file),
        log_prefix: request.log_prefix,
        window_session: None,
    };
    execute_insert_transaction(app_handle, lifecycle, request).await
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
mod execution_transaction_tests {
    use super::*;
    use crate::shortcut::clipboard_ops::{
        ClipboardBackend, ClipboardRestoreOutcome, ClipboardWriteOutcome,
    };
    use std::cell::RefCell;
    use std::collections::VecDeque;
    use std::rc::Rc;

    #[derive(Debug)]
    enum TestWriteFailure {
        BeforeChange(String),
    }

    #[derive(Debug)]
    struct TestClipboardState {
        content: String,
        revision: u64,
        restore_calls: usize,
        restore_error: Option<String>,
        write_failure: Option<TestWriteFailure>,
        capture_error: Option<String>,
        revision_error: Option<String>,
        written_parts: Vec<String>,
    }

    impl Default for TestClipboardState {
        fn default() -> Self {
            Self {
                content: "original".to_string(),
                revision: 1,
                restore_calls: 0,
                restore_error: None,
                write_failure: None,
                capture_error: None,
                revision_error: None,
                written_parts: Vec::new(),
            }
        }
    }

    struct TestClipboardBackend(Rc<RefCell<TestClipboardState>>);

    impl ClipboardBackend for TestClipboardBackend {
        type Snapshot = String;

        fn revision(&mut self) -> Result<u64, String> {
            let state = self.0.borrow();
            match &state.revision_error {
                Some(error) => Err(error.clone()),
                None => Ok(state.revision),
            }
        }

        fn capture(&mut self) -> Result<Self::Snapshot, String> {
            let state = self.0.borrow();
            match &state.capture_error {
                Some(error) => Err(error.clone()),
                None => Ok(state.content.clone()),
            }
        }

        fn write_if_owned(
            &mut self,
            part: &InsertPart,
            expected_revision: u64,
        ) -> ClipboardWriteOutcome {
            let mut state = self.0.borrow_mut();
            assert_eq!(state.revision, expected_revision);
            if let Some(TestWriteFailure::BeforeChange(error)) = state.write_failure.take() {
                return ClipboardWriteOutcome::FailedWithoutChange(error);
            }
            state.content = match part {
                InsertPart::Text(text) | InsertPart::FilePath(text) => text.clone(),
            };
            let written = state.content.clone();
            state.written_parts.push(written);
            state.revision += 1;
            ClipboardWriteOutcome::Written {
                revision: state.revision,
            }
        }

        fn restore_if_owned(
            &mut self,
            snapshot: &mut Self::Snapshot,
            expected_revision: u64,
        ) -> Result<ClipboardRestoreOutcome, String> {
            let mut state = self.0.borrow_mut();
            assert_eq!(state.revision, expected_revision);
            state.restore_calls += 1;
            if let Some(error) = state.restore_error.take() {
                return Err(error);
            }
            state.content = snapshot.clone();
            state.revision += 1;
            Ok(ClipboardRestoreOutcome::Restored)
        }
    }

    #[derive(Default)]
    struct TestPlatformState {
        delays: Vec<u64>,
        paste_calls: usize,
        paste_modes: Vec<PasteHotkeyMode>,
    }

    struct TestPlatform {
        state: Rc<RefCell<TestPlatformState>>,
        focus_confirmed: bool,
        paste_results: VecDeque<Result<(), String>>,
    }

    impl TestPlatform {
        fn succeeding(state: Rc<RefCell<TestPlatformState>>) -> Self {
            Self {
                state,
                focus_confirmed: true,
                paste_results: VecDeque::new(),
            }
        }
    }

    impl InsertExecutionPlatform for TestPlatform {
        async fn wait_for_clipboard_ready(
            &mut self,
            _part: &InsertPart,
            _thresholds: InsertFlowThresholds,
        ) -> bool {
            true
        }

        async fn wait_for_focus_stability(
            &mut self,
            _target_application: &ForegroundWindowInfo,
            _part_is_file: bool,
            _thresholds: InsertFlowThresholds,
            _timeout_log: &str,
        ) {
        }

        async fn ensure_target_focus(
            &mut self,
            _target_application: &ForegroundWindowInfo,
            _log_prefix: &str,
            _part_index: usize,
        ) -> bool {
            self.focus_confirmed
        }

        fn simulate_paste(&mut self, mode: PasteHotkeyMode) -> Result<(), String> {
            let mut state = self.state.borrow_mut();
            state.paste_calls += 1;
            state.paste_modes.push(mode);
            self.paste_results.pop_front().unwrap_or(Ok(()))
        }

        async fn delay(&mut self, delay_ms: u64) {
            self.state.borrow_mut().delays.push(delay_ms);
        }
    }

    #[derive(Default)]
    struct TestLifecycleState {
        prepare_calls: usize,
        finalize_delays: Vec<u64>,
    }

    struct TestLifecycle {
        state: Rc<RefCell<TestLifecycleState>>,
        prepare_error: Option<InsertSequenceError>,
    }

    impl TestLifecycle {
        fn succeeding(state: Rc<RefCell<TestLifecycleState>>) -> Self {
            Self {
                state,
                prepare_error: None,
            }
        }
    }

    impl InsertExecutionLifecycle for TestLifecycle {
        async fn prepare(&mut self) -> Result<(), InsertSequenceError> {
            self.state.borrow_mut().prepare_calls += 1;
            match self.prepare_error.take() {
                Some(error) => Err(error),
                None => Ok(()),
            }
        }

        async fn finalize(self, delay_ms: u64) {
            self.state.borrow_mut().finalize_delays.push(delay_ms);
        }
    }

    fn target_application() -> ForegroundWindowInfo {
        ForegroundWindowInfo {
            window_title: Some("Target".to_string()),
            process_name: Some("PID: 424242".to_string()),
            window_handle: Some("0x1234".to_string()),
            focus_handle: Some("target-focus".to_string()),
        }
    }

    async fn execute_test_transaction(
        clipboard_state: Rc<RefCell<TestClipboardState>>,
        platform: &mut TestPlatform,
        lifecycle: TestLifecycle,
        parts: &[InsertPart],
    ) -> Result<(), InsertTransactionError> {
        let app = tauri::test::mock_app();
        let target_application = target_application();
        let target = InsertTarget::resolve_with(Some(&target_application), |_| Ok(false)).unwrap();
        execute_insert_transaction_with_adapters(
            app.app_handle(),
            TestClipboardBackend(clipboard_state),
            platform,
            lifecycle,
            InsertTransactionRequest {
                sequence_parts: parts,
                target: &target,
                log_prefix: "[test]",
                error_part_label: "test part",
                separator: "",
                sentence_end: "",
            },
        )
        .await
    }

    #[tokio::test]
    async fn frozen_target_controls_template_text_and_paste_mode() {
        use crate::insert_types::InsertPartInput;
        use crate::shortcut::types::prepare_multi_token_insert_parts;
        use std::cell::Cell;
        use std::collections::HashMap;

        for terminal in [true, false] {
            let classifications = Cell::new(0);
            let mut application = target_application();
            let target = InsertTarget::resolve_with(Some(&application), |handle| {
                assert_eq!(handle, "0x1234");
                classifications.set(classifications.get() + 1);
                Ok(terminal)
            })
            .unwrap();
            application.window_handle = Some("0x9999".to_string());
            let values = crate::template::sanitize_template_values(
                &HashMap::from([("value".to_string(), "first\nsecond\tthird".to_string())]),
                target.is_terminal(),
            );
            let parts = prepare_multi_token_insert_parts(
                vec![InsertPartInput {
                    kind: "text".to_string(),
                    text: Some("{{value}}".to_string()),
                    file_path: None,
                }],
                &values,
            )
            .unwrap();
            let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
            let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
            let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
            let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
            let app = tauri::test::mock_app();

            execute_insert_transaction_with_adapters(
                app.app_handle(),
                TestClipboardBackend(Rc::clone(&clipboard_state)),
                &mut platform,
                TestLifecycle::succeeding(lifecycle_state),
                InsertTransactionRequest {
                    sequence_parts: &parts,
                    target: &target,
                    log_prefix: "[test]",
                    error_part_label: "test part",
                    separator: "",
                    sentence_end: "",
                },
            )
            .await
            .unwrap();

            assert_eq!(classifications.get(), 1);
            assert_eq!(
                target.application().window_handle.as_deref(),
                Some("0x1234")
            );
            assert_eq!(
                clipboard_state.borrow().written_parts,
                vec![if terminal {
                    "first second third"
                } else {
                    "first\nsecond\tthird"
                }]
            );
            assert_eq!(
                platform_state.borrow().paste_modes,
                vec![if terminal {
                    PasteHotkeyMode::CtrlShiftV
                } else {
                    PasteHotkeyMode::Standard
                }]
            );
            assert_eq!(clipboard_state.borrow().content, "original");
        }
    }

    #[tokio::test]
    async fn clipboard_acquisition_failure_leaves_window_and_clipboard_untouched() {
        for capture_failure in [true, false] {
            let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
                capture_error: capture_failure.then(|| "snapshot failed".to_string()),
                revision_error: (!capture_failure).then(|| "revision failed".to_string()),
                ..TestClipboardState::default()
            }));
            let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
            let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
            let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));

            let error = execute_test_transaction(
                Rc::clone(&clipboard_state),
                &mut platform,
                TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
                &[InsertPart::Text("inserted".to_string())],
            )
            .await
            .expect_err("clipboard acquisition fails before changing the window");

            assert!(matches!(
                error.sequence_error(),
                InsertSequenceError::ClipboardCopy(_)
            ));
            assert_eq!(lifecycle_state.borrow().prepare_calls, 0);
            assert!(lifecycle_state.borrow().finalize_delays.is_empty());
            assert_eq!(platform_state.borrow().paste_calls, 0);
            assert_eq!(clipboard_state.borrow().content, "original");
            assert_eq!(clipboard_state.borrow().restore_calls, 0);
        }
    }

    #[tokio::test]
    async fn successful_transaction_finalizes_then_restores_clipboard() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));

        execute_test_transaction(
            Rc::clone(&clipboard_state),
            &mut platform,
            TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
            &[InsertPart::Text("inserted".to_string())],
        )
        .await
        .expect("transaction succeeds");

        let delay = get_insert_flow_thresholds(false).post_paste_restore_delay_ms;
        assert_eq!(lifecycle_state.borrow().prepare_calls, 1);
        assert_eq!(lifecycle_state.borrow().finalize_delays, vec![delay]);
        assert_eq!(platform_state.borrow().delays, vec![delay]);
        assert_eq!(clipboard_state.borrow().content, "original");
        assert_eq!(clipboard_state.borrow().restore_calls, 1);
    }

    #[tokio::test]
    async fn unavailable_file_is_skipped_during_execution() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
        let parts = [
            InsertPart::FilePath("/definitely/missing/insert-plan.txt".to_string()),
            InsertPart::Text("inserted".to_string()),
        ];

        execute_test_transaction(
            Rc::clone(&clipboard_state),
            &mut platform,
            TestLifecycle::succeeding(lifecycle_state),
            &parts,
        )
        .await
        .expect("remaining text part succeeds");

        assert_eq!(platform_state.borrow().paste_calls, 1);
        assert_eq!(clipboard_state.borrow().content, "original");
    }

    #[tokio::test]
    async fn all_unavailable_files_fail_during_execution() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
        let parts = [InsertPart::FilePath(
            "/definitely/missing/insert-plan.txt".to_string(),
        )];

        let error = execute_test_transaction(
            clipboard_state,
            &mut platform,
            TestLifecycle::succeeding(lifecycle_state),
            &parts,
        )
        .await
        .expect_err("all unavailable files fail");

        assert!(matches!(
            error.sequence_error(),
            InsertSequenceError::ClipboardCopy(_)
        ));
        assert_eq!(platform_state.borrow().paste_calls, 0);
    }

    #[tokio::test]
    async fn paste_and_restore_failures_keep_the_paste_error_kind() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
            restore_error: Some("restore failed".to_string()),
            ..TestClipboardState::default()
        }));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
        platform
            .paste_results
            .push_back(Err("paste failed".to_string()));

        let error = execute_test_transaction(
            clipboard_state,
            &mut platform,
            TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
            &[InsertPart::Text("inserted".to_string())],
        )
        .await
        .expect_err("transaction fails");

        assert!(matches!(
            error.sequence_error(),
            InsertSequenceError::PasteSimulation(_)
        ));
        assert!(error.cleanup_failed());
        assert!(error.to_string().contains("paste failed"));
        assert!(error.to_string().contains("restore failed"));
        assert_eq!(platform_state.borrow().delays.len(), 1);
        assert_eq!(lifecycle_state.borrow().finalize_delays.len(), 1);
    }

    #[tokio::test]
    async fn clipboard_write_failure_finalizes_without_restore_delay() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
            write_failure: Some(TestWriteFailure::BeforeChange("write failed".to_string())),
            ..TestClipboardState::default()
        }));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));

        let error = execute_test_transaction(
            Rc::clone(&clipboard_state),
            &mut platform,
            TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
            &[InsertPart::Text("inserted".to_string())],
        )
        .await
        .expect_err("transaction fails");

        assert!(matches!(
            error.sequence_error(),
            InsertSequenceError::ClipboardCopy(_)
        ));
        assert!(!error.cleanup_failed());
        assert!(platform_state.borrow().delays.is_empty());
        assert_eq!(lifecycle_state.borrow().finalize_delays.len(), 1);
        assert_eq!(clipboard_state.borrow().restore_calls, 0);
    }

    #[tokio::test]
    async fn lifecycle_prepare_failure_restores_without_finalizing() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
        let lifecycle = TestLifecycle {
            state: Rc::clone(&lifecycle_state),
            prepare_error: Some(InsertSequenceError::FocusDriftAbort(
                "focus drift".to_string(),
            )),
        };

        let error = execute_test_transaction(
            clipboard_state,
            &mut platform,
            lifecycle,
            &[InsertPart::Text("inserted".to_string())],
        )
        .await
        .expect_err("transaction fails");

        assert!(matches!(
            error.sequence_error(),
            InsertSequenceError::FocusDriftAbort(_)
        ));
        assert!(!error.cleanup_failed());
        assert!(lifecycle_state.borrow().finalize_delays.is_empty());
        assert_eq!(platform_state.borrow().paste_calls, 0);
        assert!(platform_state.borrow().delays.is_empty());
    }

    #[tokio::test]
    async fn focus_drift_restores_written_clipboard_without_pasting() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
        platform.focus_confirmed = false;

        let error = execute_test_transaction(
            Rc::clone(&clipboard_state),
            &mut platform,
            TestLifecycle::succeeding(lifecycle_state),
            &[InsertPart::Text("inserted".to_string())],
        )
        .await
        .expect_err("transaction fails");

        assert!(matches!(
            error.sequence_error(),
            InsertSequenceError::FocusDriftAbort(_)
        ));
        assert!(!error.cleanup_failed());
        assert_eq!(platform_state.borrow().paste_calls, 0);
        assert_eq!(clipboard_state.borrow().content, "original");
        assert_eq!(clipboard_state.borrow().restore_calls, 1);
    }

    #[tokio::test]
    async fn focus_drift_and_restore_failure_remain_distinguishable() {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
            restore_error: Some("restore failed".to_string()),
            ..TestClipboardState::default()
        }));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(platform_state);
        platform.focus_confirmed = false;

        let error = execute_test_transaction(
            clipboard_state,
            &mut platform,
            TestLifecycle::succeeding(lifecycle_state),
            &[InsertPart::Text("inserted".to_string())],
        )
        .await
        .expect_err("transaction fails");

        assert!(matches!(
            error.sequence_error(),
            InsertSequenceError::FocusDriftAbort(_)
        ));
        assert!(error.cleanup_failed());
        assert!(error.to_string().contains("restore failed"));
    }
}
