use tauri::{AppHandle, Manager, WebviewWindow};

/// Restore and activate the main window for direct user interaction.
///
/// Sequence is always: `capture target → unminimize → show → focus`.
/// On Windows we additionally retry focus confirmation because foreground
/// activation can be temporarily denied during restore transitions.
///
/// `capture_target_application` is called BEFORE showing the window so that
/// `target_application` always reflects the app the user was in when they
/// opened PressInsert — regardless of which caller invoked this function
/// (show_main_window command, single-instance reopen, macOS Dock Reopen,
/// show_insert_window's activation closure).
pub fn restore_main_window_for_interaction(
    app_handle: &AppHandle,
    log_prefix: &str,
) -> Result<(), String> {
    #[cfg(any(windows, target_os = "macos"))]
    {
        if let Some(state) = app_handle.try_state::<crate::insert_session::ShortcutGlobalState>() {
            crate::shortcut::capture_target_application(state.inner(), log_prefix);
        }
    }

    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found".to_string())?;

    let _ = window.unminimize();
    window.show().map_err(|e| e.to_string())?;

    confirm_window_focus(&window, log_prefix);

    Ok(())
}

#[cfg(target_os = "windows")]
fn confirm_window_focus(window: &WebviewWindow, log_prefix: &str) {
    const FOCUS_RETRY_COUNT: usize = 10;
    const FOCUS_RETRY_WAIT_MS: u64 = 35;
    const FOCUS_BOOST_START_ATTEMPT: usize = 4;
    const FOCUS_BOOST_SETTLE_MS: u64 = 20;

    let original_always_on_top = window.is_always_on_top().unwrap_or(false);
    let mut focus_boost_active = false;

    for attempt in 0..FOCUS_RETRY_COUNT {
        if !original_always_on_top && !focus_boost_active && attempt >= FOCUS_BOOST_START_ATTEMPT {
            if let Err(error) = window.set_always_on_top(true) {
                tracing::error!(context = log_prefix, error = %error, "Failed to enable temporary always-on-top focus boost");
            } else {
                focus_boost_active = true;
            }
        }

        if let Err(error) = window.set_focus() {
            tracing::error!(context = log_prefix, error = %error, "Failed to focus main window");
        }

        match window.is_focused() {
            Ok(true) => {
                if focus_boost_active {
                    std::thread::sleep(std::time::Duration::from_millis(FOCUS_BOOST_SETTLE_MS));
                    if let Err(e) = window.set_always_on_top(false) {
                        tracing::error!(context = log_prefix, error = %e, "Failed to revert always-on-top after focus boost");
                    }
                }
                return;
            }
            Ok(false) => {}
            Err(error) => {
                tracing::error!(context = log_prefix, error = %error, "Failed to query main window focus state");
            }
        }

        if attempt + 1 < FOCUS_RETRY_COUNT {
            std::thread::sleep(std::time::Duration::from_millis(FOCUS_RETRY_WAIT_MS));
        }
    }

    if focus_boost_active {
        if let Err(e) = window.set_always_on_top(false) {
            tracing::error!(context = log_prefix, error = %e, "Failed to revert always-on-top after focus boost timeout");
        }
    }

    tracing::warn!(
        context = log_prefix,
        "Main window focus not confirmed after restore retries"
    );
}

// ponytail: macOS set_focus (activateIgnoringOtherApps) is reliable — no retry needed.
#[cfg(not(target_os = "windows"))]
fn confirm_window_focus(window: &WebviewWindow, log_prefix: &str) {
    if let Err(error) = window.set_focus() {
        tracing::error!(context = log_prefix, error = %error, "Failed to focus main window");
    }
}
