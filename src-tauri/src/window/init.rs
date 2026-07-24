use tauri::{AppHandle, Manager, State};

use crate::insert_session::{end_main_window_input_flow, ShortcutGlobalState};
use crate::window::behavior::{
    get_startup_window_presentation, parse_persisted_window_behavior, WindowState,
    WINDOW_BEHAVIOR_SETTING_KEY,
};
use crate::window::geometry::{
    get_monitor_bounds, get_saved_window_geometry, restore_window_geometry,
    should_restore_window_geometry,
};
use crate::window::{get_stored_window_behavior, WindowBehaviorMode};

/// Initialize window state from settings
pub fn init_window_state(app_handle: &AppHandle, launch_in_background: bool) -> Result<(), String> {
    app_handle.manage(WindowState::default());

    let saved_mode = crate::services::get_setting(app_handle, WINDOW_BEHAVIOR_SETTING_KEY)?
        .as_deref()
        .and_then(parse_persisted_window_behavior)
        .unwrap_or(WindowBehaviorMode::Normal);

    let startup_presentation = get_startup_window_presentation(&saved_mode, launch_in_background);

    // Store initial window behavior in memory without re-writing database state.
    {
        let state: State<WindowState> = app_handle.state();
        let mut current_mode = state
            .behavior_mode
            .lock()
            .map_err(|e| format!("Failed to lock window state: {}", e))?;
        *current_mode = saved_mode;
    }

    if let Some(window) = app_handle.get_webview_window("main") {
        if let Some(saved_geometry) = get_saved_window_geometry(app_handle)? {
            let monitor_bounds = get_monitor_bounds(&window)?;
            if should_restore_window_geometry(&saved_geometry, &monitor_bounds) {
                restore_window_geometry(&window, &saved_geometry)?;
            }
        }

        window
            .set_always_on_top(startup_presentation.always_on_top)
            .map_err(|e| e.to_string())?;

        // Match apply_window_behavior: always-on-top windows must join all
        // Spaces/workspaces so the user can switch to the app from any desktop.
        if let Err(e) = window.set_visible_on_all_workspaces(startup_presentation.always_on_top) {
            tracing::error!(error = %e, "Failed to set visible on all workspaces at startup");
        }

        if startup_presentation.visible {
            // Capture the foreground window BEFORE showing the main window.
            // Without this, target_application is unset when the user triggers
            // an insert (middle-click, context menu, Enter) from the startup
            // window without first pressing the Insert key — the paste would
            // have no target to restore focus to.
            #[cfg(any(windows, target_os = "macos"))]
            {
                if let Some(state) = app_handle.try_state::<ShortcutGlobalState>() {
                    crate::shortcut::capture_target_application(
                        state.inner(),
                        "[init_window_state]",
                    );
                }
            }
            window.show().map_err(|e| e.to_string())?;
        } else {
            window.hide().map_err(|e| e.to_string())?;
        }

        // Close-to-tray: prevent close, hide instead (unless quitting).
        let app_handle_clone = app_handle.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // During quit (e.g. NSApp.terminate()), let the window close
                // normally so Cocoa's termination sequence can complete.
                let state: State<WindowState> = app_handle_clone.state();
                use std::sync::atomic::Ordering;
                if state.is_quitting.load(Ordering::SeqCst) {
                    return;
                }

                let mode = get_stored_window_behavior(&app_handle_clone).unwrap_or_default();

                // Always send close action to tray instead of exiting the app.
                api.prevent_close();
                if let Some(w) = app_handle_clone.get_webview_window("main") {
                    // For non-AlwaysOnTop modes, disable always-on-top so the
                    // window does not stay topmost while hidden in the tray.
                    // AlwaysOnTop mode preserves its flag since topmost is
                    // the expected behavior when the window is shown again.
                    if mode != WindowBehaviorMode::AlwaysOnTop {
                        if let Err(e) = w.set_always_on_top(false) {
                            tracing::error!(error = %e, "Failed to disable always-on-top on close-to-tray");
                        }
                    }
                    let _ = w.hide();
                }
                let shortcut_state: State<ShortcutGlobalState> = app_handle_clone.state();
                if let Err(error) = end_main_window_input_flow(shortcut_state.inner()) {
                    tracing::error!(error = %error, "Failed to clear main window input flow on tray close");
                }
            }

            // When PressInsert loses focus, capture the new foreground window
            // as target_application.
            //
            // In AlwaysOnTop mode the window stays visible after an insert.
            // Without this handler, target_application retains the value from
            // the original show_insert_window call — if the user switches to a
            // different app and triggers another insert from the still-visible
            // PressInsert window, the paste goes to the stale target.
            //
            // The Focused(false) event also fires during the insert flow when
            // the window is hidden/minimized. We guard against that by checking
            // active_insert_session — if an insert is in progress, the insert
            // flow manages target_application itself.
            if matches!(event, tauri::WindowEvent::Focused(false)) {
                #[cfg(any(windows, target_os = "macos"))]
                if let Some(state) = app_handle_clone.try_state::<ShortcutGlobalState>() {
                    let state = state.inner();
                    let has_active_session = state
                        .active_insert_session
                        .lock()
                        .map(|guard| guard.is_some())
                        .unwrap_or(false);
                    if !has_active_session {
                        let app_handle_for_capture = app_handle_clone.clone();
                        tauri::async_runtime::spawn(async move {
                            // Delay to let the OS complete the focus transition.
                            // NSWorkspace.frontmostApplication (macOS) and
                            // GetForegroundWindow (Windows) may not reflect the
                            // new foreground at the exact moment Focused(false)
                            // fires.
                            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                            if let Some(state) =
                                app_handle_for_capture.try_state::<ShortcutGlobalState>()
                            {
                                // Re-check: an insert may have started during the delay.
                                let still_active = state
                                    .inner()
                                    .active_insert_session
                                    .lock()
                                    .map(|guard| guard.is_some())
                                    .unwrap_or(false);
                                if !still_active {
                                    crate::shortcut::capture_target_application(
                                        state.inner(),
                                        "[window_focus_lost]",
                                    );
                                }
                            }
                        });
                    }
                }
            }
        });

        // Minimize-to-tray polling for Windows.
        // Tauri 2.0 doesn't expose a minimize event, so poll instead.
        // This task runs for the app lifetime; tokio cleans it up on exit.
        #[cfg(target_os = "windows")]
        {
            let app_handle_clone = app_handle.clone();
            let window_clone = window.clone();
            tauri::async_runtime::spawn(async move {
                let mut was_minimized = false;
                loop {
                    tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
                    if let Ok(true) = window_clone.is_minimized() {
                        let mode =
                            get_stored_window_behavior(&app_handle_clone).unwrap_or_default();
                        if mode == WindowBehaviorMode::Minimize && !was_minimized {
                            let _ = window_clone.hide();
                            was_minimized = true;
                        }
                    } else {
                        was_minimized = false;
                    }
                }
            });
        }
    }

    Ok(())
}
