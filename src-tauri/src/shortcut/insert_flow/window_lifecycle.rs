//! Main-window lifecycle around a finalized insert transaction.
//!
//! The module owns window transition, abort restoration, focus preparation, and
//! the main-window Insert Session hand-off. Clipboard mutation and per-part
//! execution remain in the transaction module.

use super::focus::prepare_focus_for_insert;
use super::log_stage_timing;
use super::transaction::{
    execute_insert_transaction, InsertExecutionLifecycle, InsertSequenceError,
    InsertTransactionError, InsertTransactionRequest,
};
use crate::insert_session::{
    begin_main_window_input_flow, commit_main_window_input_flow, end_main_window_input_flow,
    rollback_main_window_input_flow, ShortcutGlobalState,
};
use crate::shortcut::types::{build_focus_restore_plan, get_insert_flow_thresholds, InsertPart};
use crate::ErrorContext;
use tauri::{AppHandle, Manager};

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

/// A main window is clear for insert when it can no longer take the paste.
///
/// Normal mode prefers the Dock minimize state, but a hidden window is also
/// clear. macOS can report `isMiniaturized == false` for a window that is
/// already offscreen, and it can leave that flag false for a turn after
/// `miniaturize:` returns.
pub(crate) fn main_window_is_clear_for_insert(
    behavior_mode: &crate::window::WindowBehaviorMode,
    minimized: bool,
    visible: bool,
) -> bool {
    match behavior_mode {
        crate::window::WindowBehaviorMode::Normal => minimized || !visible,
        crate::window::WindowBehaviorMode::Minimize
        | crate::window::WindowBehaviorMode::AlwaysOnTop => !visible,
    }
}

const WINDOW_CLEAR_ATTEMPTS: u32 = 8;
const WINDOW_CLEAR_INTERVAL: std::time::Duration = std::time::Duration::from_millis(25);

fn read_main_window_placement(window: &tauri::WebviewWindow) -> Result<(bool, bool), String> {
    let minimized = window
        .is_minimized()
        .context("Failed to confirm main window minimize")?;
    let visible = window
        .is_visible()
        .context("Failed to confirm main window visibility")?;
    Ok((minimized, visible))
}

/// Wait until the main window is minimized or hidden.
///
/// `minimize()` only queues the AppKit call. The following visibility read can
/// run before the window server marks the window miniaturized. When Normal
/// mode is still onscreen after that wait, hide it so the paste cannot land
/// in PressInsert.
pub(crate) async fn confirm_main_window_cleared_for_insert(
    window: &tauri::WebviewWindow,
    behavior_mode: &crate::window::WindowBehaviorMode,
) -> Result<(), String> {
    for attempt in 0..WINDOW_CLEAR_ATTEMPTS {
        let (minimized, visible) = read_main_window_placement(window)?;
        if main_window_is_clear_for_insert(behavior_mode, minimized, visible) {
            return Ok(());
        }
        if attempt + 1 == WINDOW_CLEAR_ATTEMPTS {
            if matches!(behavior_mode, crate::window::WindowBehaviorMode::Normal) && visible {
                tracing::warn!(
                    minimized,
                    visible,
                    "Main window stayed onscreen after minimize; hiding it before insert"
                );
                window.hide().context("Failed to hide window")?;
                let (minimized, visible) = read_main_window_placement(window)?;
                if main_window_is_clear_for_insert(behavior_mode, minimized, visible) {
                    return Ok(());
                }
            }
            break;
        }
        tokio::time::sleep(WINDOW_CLEAR_INTERVAL).await;
    }

    Err("Main window did not hide or minimize before insert".to_string())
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
    target: &crate::shortcut::foreground::InsertTarget,
    has_file_payload: bool,
    log_prefix: &str,
) -> Result<InsertWindowSession, String> {
    let window_session = InsertWindowSession::begin(app_handle, log_prefix)?;
    if let Err(error) = confirm_main_window_cleared_for_insert(
        &window_session.window,
        window_session.behavior_mode(),
    )
    .await
    {
        window_session.restore_after_abort(log_prefix);
        return Err(error);
    }
    let focus_restore_plan =
        build_focus_restore_plan(window_session.behavior_mode(), has_file_payload);
    let focus_restore_started_at = std::time::Instant::now();
    let focus_result = prepare_focus_for_insert(
        target,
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

struct MainWindowInsertLifecycle<'a> {
    app_handle: &'a AppHandle,
    state: &'a ShortcutGlobalState,
    target: &'a crate::shortcut::foreground::InsertTarget,
    has_file_payload: bool,
    log_prefix: &'a str,
    window_session: Option<InsertWindowSession>,
}

impl InsertExecutionLifecycle for MainWindowInsertLifecycle<'_> {
    async fn prepare(&mut self) -> Result<(), InsertSequenceError> {
        let _transition = self.state.lock_main_window_transition().await;
        let session = prepare_main_window_insert(
            self.app_handle,
            self.target,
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
        target: request.target,
        has_file_payload: request.sequence_parts.iter().any(InsertPart::is_file),
        log_prefix: request.log_prefix,
        window_session: None,
    };
    execute_insert_transaction(app_handle, lifecycle, request).await
}

#[cfg(test)]
mod tests {
    use super::main_window_is_clear_for_insert;
    use crate::window::WindowBehaviorMode;

    #[test]
    fn normal_mode_treats_a_hidden_window_as_clear() {
        assert!(main_window_is_clear_for_insert(
            &WindowBehaviorMode::Normal,
            false,
            false
        ));
    }

    #[test]
    fn normal_mode_treats_a_minimized_window_as_clear() {
        assert!(main_window_is_clear_for_insert(
            &WindowBehaviorMode::Normal,
            true,
            true
        ));
        assert!(main_window_is_clear_for_insert(
            &WindowBehaviorMode::Normal,
            true,
            false
        ));
    }

    #[test]
    fn normal_mode_rejects_a_visible_window_that_is_not_minimized() {
        assert!(!main_window_is_clear_for_insert(
            &WindowBehaviorMode::Normal,
            false,
            true
        ));
    }

    #[test]
    fn hide_modes_require_the_window_to_be_offscreen() {
        assert!(!main_window_is_clear_for_insert(
            &WindowBehaviorMode::Minimize,
            true,
            true
        ));
        assert!(main_window_is_clear_for_insert(
            &WindowBehaviorMode::Minimize,
            false,
            false
        ));
        assert!(main_window_is_clear_for_insert(
            &WindowBehaviorMode::AlwaysOnTop,
            false,
            false
        ));
        assert!(!main_window_is_clear_for_insert(
            &WindowBehaviorMode::AlwaysOnTop,
            false,
            true
        ));
    }
}
