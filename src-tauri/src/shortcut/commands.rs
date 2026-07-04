//! Tauri command handlers for the shortcut (insert) subsystem.
//!
//! Exposes the public IPC surface:
//! * [`register_insert_shortcut`] / [`unregister_insert_shortcut`] — manage the
//!   global Insert key hotkey.
//! * [`show_insert_window`] / [`hide_insert_window`] — control the quick-insert
//!   popup.
//! * [`copy_and_paste_content`] — copy content to clipboard, paste into the
//!   foreground app, and restore focus (single-insert flow).
//! * [`combo_*`] commands — orchestrate the multi-part combo-insert flow
//!   (write clipboard parts → simulate paste → restore focus).

use crate::insert_session::{
    derive_focus_target, end_main_window_input_flow, ensure_insert_session_available,
    ForegroundWindowInfo, InsertSessionOwner, ShortcutGlobalState,
};
use crate::shortcut::clipboard_ops::copy_to_clipboard_internal;
use crate::shortcut::foreground::{
    get_foreground_window_info_internal, previous_window_snapshot,
    update_previous_window_from_observed,
};
use crate::shortcut::insert_flow::{
    activate_main_window_input_flow, begin_main_window_insert_guard, execute_insert_sequence,
    prepare_main_window_insert,
};
use crate::shortcut::paste::simulate_paste_for_app;
use crate::shortcut::types::{
    build_insert_success_result, build_manual_paste_result, detect_insert_runtime_context,
    get_insert_flow_thresholds, prepare_combo_insert_parts, CopyPasteResult, FocusAnchorContext,
    FocusAnchorRect, FocusPreparationOptions, InsertFlowKind, InsertPartInput, PasteHotkeyMode,
};
use crate::ErrorContext;
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Propagate `Result::Err` with a warning log before returning.
macro_rules! track_err {
    ($state:expr, $expr:expr) => {
        match $expr {
            Ok(val) => val,
            Err(e) => {
                tracing::warn!(context = "[combo_perform_insert]", error = %e, "Insert stage failed");
                return Err(e);
            }
        }
    };
}

/// Ctrl+Option+I (⌃⌥I) / Cmd+Option+I (⌘⌥I) on macOS, Ctrl+Alt+I on other platforms.
/// Provides an alternative trigger for devices without an Insert key (e.g. MacBook keyboards).
///
/// On macOS this function is only used on non-macOS platforms (see
/// [`register_insert_shortcut`]). The actual macOS shortcut handling is done
/// via `rdev::grab` in `pi_trigger/unix_impl.rs` because Carbon's
/// `RegisterEventHotKey` does not deliver events on macOS 26+ in a Tauri context.
fn ctrl_alt_i_shortcut() -> Shortcut {
    Shortcut::new(
        Some(Modifiers::CONTROL | Modifiers::ALT),
        tauri_plugin_global_shortcut::Code::KeyI,
    )
}

/// Insert key shortcut — the classic single-key trigger for full-size keyboards.
fn insert_key_shortcut() -> Shortcut {
    Shortcut::new(None, tauri_plugin_global_shortcut::Code::Insert)
}

/// Register the Insert key and Ctrl+Alt+I global shortcuts.
#[tauri::command]
pub async fn register_insert_shortcut(app_handle: AppHandle) -> Result<bool, String> {
    let shortcut_manager = app_handle.global_shortcut();

    // Register Insert key shortcut
    let insert_shortcut = insert_key_shortcut();
    if shortcut_manager.is_registered(insert_shortcut) {
        tracing::warn!("Insert key shortcut already registered, skipping");
    } else {
        shortcut_manager
            .on_shortcut(insert_shortcut, move |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    if let Err(e) = app.emit(crate::events::INSERT_KEY_PRESSED, ()) {
                        tracing::error!(error = %e, "Failed to emit insert_key_pressed event");
                    }
                }
            })
            .context("Failed to register Insert shortcut")?;
        tracing::info!("Insert key shortcut registered successfully");
    }

    // On macOS, Ctrl+Alt+I is handled by the rdev::grab callback in pi_trigger
    // (tauri_plugin_global_shortcut's RegisterEventHotKey doesn't deliver
    // events on macOS 26+ in a Tauri context).
    #[cfg(not(target_os = "macos"))]
    {
        let ctrl_alt_i = ctrl_alt_i_shortcut();
        if shortcut_manager.is_registered(ctrl_alt_i) {
            tracing::warn!("Ctrl+Alt+I shortcut already registered, skipping");
        } else {
            shortcut_manager
                .on_shortcut(ctrl_alt_i, move |app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Err(e) = app.emit(crate::events::INSERT_KEY_PRESSED, ()) {
                            tracing::error!(error = %e, "Failed to emit insert_key_pressed event");
                        }
                    }
                })
                .context("Failed to register Ctrl+Alt+I shortcut")?;
            tracing::info!("Ctrl+Alt+I shortcut registered successfully");
        }
    }

    Ok(true)
}

/// Unregister the Insert key and Ctrl+Alt+I global shortcuts.
#[tauri::command]
pub async fn unregister_insert_shortcut(app_handle: AppHandle) -> Result<bool, String> {
    let shortcut_manager = app_handle.global_shortcut();

    shortcut_manager
        .unregister(insert_key_shortcut())
        .context("Failed to unregister Insert shortcut")?;

    // Best-effort unregistration — may not have been registered on all platforms
    let ctrl_alt_i = ctrl_alt_i_shortcut();
    if shortcut_manager.is_registered(ctrl_alt_i) {
        shortcut_manager
            .unregister(ctrl_alt_i)
            .context("Failed to unregister Ctrl+Alt+I shortcut")?;
        tracing::info!("Ctrl+Alt+I shortcut unregistered");
    }

    Ok(true)
}

/// Show the main insert window and capture foreground window info for later paste targeting.
#[tauri::command]
pub async fn show_insert_window(
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
) -> Result<ForegroundWindowInfo, String> {
    tracing::info!("Starting show_insert_window operation");
    let observed_foreground = get_foreground_window_info_internal();
    let foreground_info =
        update_previous_window_from_observed(&state, observed_foreground, "[show_insert_window]")?;
    tracing::debug!(title = ?foreground_info.window_title, "Previous window captured");

    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;

    let should_always_on_top = {
        let window_state = app_handle.state::<crate::window::WindowState>();
        let behavior_mode = window_state
            .behavior_mode
            .lock()
            .context("Failed to lock window state")?;
        let is_always_on_top = matches!(
            *behavior_mode,
            crate::window::WindowBehaviorMode::AlwaysOnTop
        );
        tracing::debug!(mode = ?*behavior_mode, always_on_top = is_always_on_top, "Current behavior mode");
        is_always_on_top
    };

    activate_main_window_input_flow(
        &state,
        derive_focus_target(&foreground_info),
        || -> Result<(), String> {
            crate::window::restore_main_window_for_interaction(
                &app_handle,
                "[show_insert_window]",
            )?;

            if should_always_on_top {
                window
                    .set_always_on_top(true)
                    .context("Failed to set always on top")?;
            }

            Ok(())
        },
    )?;

    tracing::info!("Window shown successfully");

    Ok(foreground_info)
}

/// Hide the insert window according to the current behavior mode (minimize/hide/always-on-top).
#[tauri::command]
pub async fn hide_insert_window(
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
) -> Result<bool, String> {
    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;

    let window_state = app_handle.state::<crate::window::WindowState>();
    let behavior_mode = window_state
        .behavior_mode
        .lock()
        .context("Failed to lock window state")?
        .clone();

    tracing::debug!(mode = ?behavior_mode, "Hiding window");

    if !matches!(
        behavior_mode,
        crate::window::WindowBehaviorMode::AlwaysOnTop
    ) {
        if let Err(e) = window.set_always_on_top(false) {
            tracing::error!(error = %e, "Failed to disable always-on-top");
        }
    }

    match behavior_mode {
        crate::window::WindowBehaviorMode::Normal => {
            tracing::info!("Minimizing window to taskbar");
            window.minimize().context("Failed to minimize window")?;
            tracing::info!("Window minimized to taskbar");
        }
        crate::window::WindowBehaviorMode::Minimize => {
            tracing::info!("Hiding window to tray");
            window.hide().context("Failed to hide window")?;
            tracing::info!("Window hidden to tray");
        }
        crate::window::WindowBehaviorMode::AlwaysOnTop => {
            tracing::warn!("Called in always-on-top mode, skipping hide");
        }
    }

    end_main_window_input_flow(&state)?;

    Ok(true)
}

/// Get information about the current foreground window (title, handle, focus).
#[tauri::command]
pub async fn get_foreground_window_info_cmd() -> Result<ForegroundWindowInfo, String> {
    Ok(get_foreground_window_info_internal())
}

/// Get the focus anchor rectangle from the previously focused window (for positioning popups).
#[tauri::command]
pub async fn get_previous_focus_anchor_rect(
    state: State<'_, ShortcutGlobalState>,
) -> Result<Option<FocusAnchorRect>, String> {
    let previous_window = previous_window_snapshot(&state)?;

    #[cfg(windows)]
    {
        use crate::shortcut::foreground::get_focus_anchor_rect_from_handle;
        if let Some(window) = previous_window {
            if let Some(focus_handle) = window.focus_handle.as_deref() {
                if let Some(rect) = get_focus_anchor_rect_from_handle(focus_handle) {
                    return Ok(Some(rect));
                }
            }

            if let Some(window_handle) = window.window_handle.as_deref() {
                if let Some(rect) = get_focus_anchor_rect_from_handle(window_handle) {
                    return Ok(Some(rect));
                }
            }
        }
        Ok(None)
    }

    #[cfg(not(windows))]
    #[cfg(not(target_os = "macos"))]
    {
        let _ = previous_window;
        Ok(None)
    }

    #[cfg(target_os = "macos")]
    {
        use crate::shortcut::foreground::get_focus_anchor_rect_from_handle;
        if let Some(window) = previous_window {
            if let Some(focus_handle) = window.focus_handle.as_deref() {
                if let Some(rect) = get_focus_anchor_rect_from_handle(focus_handle) {
                    return Ok(Some(rect));
                }
            }

            if let Some(window_handle) = window.window_handle.as_deref() {
                if let Some(rect) = get_focus_anchor_rect_from_handle(window_handle) {
                    return Ok(Some(rect));
                }
            }
        }
        Ok(None)
    }
}

/// Get the focus anchor context (rect + monitor work area) from the previously focused window.
#[tauri::command]
pub async fn get_previous_focus_anchor_context(
    state: State<'_, ShortcutGlobalState>,
) -> Result<Option<FocusAnchorContext>, String> {
    let previous_window = previous_window_snapshot(&state)?;

    #[cfg(windows)]
    {
        use crate::shortcut::foreground::{
            get_focus_anchor_rect_from_handle, get_monitor_work_area_from_handle,
        };
        let Some(window) = previous_window else {
            return Ok(None);
        };

        let focus_handle = window.focus_handle.clone();
        let window_handle = window.window_handle.clone();

        let primary_handle = focus_handle
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .or(window_handle
                .as_deref()
                .filter(|value| !value.trim().is_empty()));

        let fallback_handle = window_handle
            .as_deref()
            .filter(|value| !value.trim().is_empty());

        let Some(primary_handle_value) = primary_handle else {
            return Ok(None);
        };

        let anchor = get_focus_anchor_rect_from_handle(primary_handle_value)
            .or_else(|| fallback_handle.and_then(get_focus_anchor_rect_from_handle));

        let monitor_work_area = get_monitor_work_area_from_handle(primary_handle_value)
            .or_else(|| fallback_handle.and_then(get_monitor_work_area_from_handle));

        match (anchor, monitor_work_area) {
            (Some(anchor), Some(monitor_work_area)) => Ok(Some(FocusAnchorContext {
                anchor,
                monitor_work_area,
            })),
            _ => Ok(None),
        }
    }

    #[cfg(not(windows))]
    #[cfg(not(target_os = "macos"))]
    {
        let _ = previous_window;
        Ok(None)
    }

    #[cfg(target_os = "macos")]
    {
        use crate::shortcut::foreground::{
            get_focus_anchor_rect_from_handle, get_monitor_work_area_from_handle,
        };
        let Some(window) = previous_window else {
            return Ok(None);
        };

        let focus_handle = window.focus_handle.clone();
        let window_handle = window.window_handle.clone();

        let primary_handle = focus_handle
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .or(window_handle
                .as_deref()
                .filter(|value| !value.trim().is_empty()));

        let fallback_handle = window_handle
            .as_deref()
            .filter(|value| !value.trim().is_empty());

        let Some(primary_handle_value) = primary_handle else {
            return Ok(None);
        };

        let anchor = get_focus_anchor_rect_from_handle(primary_handle_value)
            .or_else(|| fallback_handle.and_then(get_focus_anchor_rect_from_handle));

        let monitor_work_area = get_monitor_work_area_from_handle(primary_handle_value)
            .or_else(|| fallback_handle.and_then(get_monitor_work_area_from_handle));

        match (anchor, monitor_work_area) {
            (Some(anchor), Some(monitor_work_area)) => Ok(Some(FocusAnchorContext {
                anchor,
                monitor_work_area,
            })),
            _ => Ok(None),
        }
    }
}

/// Copy content to clipboard and simulate a paste into the previous foreground window.
///
/// Delegates to [`InsertCoordinator::execute_single_insert`] for the full pipeline:
/// clipboard write, focus restore, paste simulation, and post-paste window restore.
#[tauri::command]
pub async fn copy_and_paste_content(
    app_handle: AppHandle,
    content_id: i64,
    state: State<'_, ShortcutGlobalState>,
    template_values: Option<HashMap<String, String>>,
) -> Result<CopyPasteResult, String> {
    tracing::info!(content_id = content_id, "Starting copy_and_paste operation");
    state
        .coordinator
        .execute_single_insert(&app_handle, &state, content_id, template_values)
        .await
}

/// Write text to the system clipboard (combo insert step).
#[tauri::command]
pub async fn combo_write_clipboard(text: String) -> Result<(), String> {
    copy_to_clipboard_internal(&text)
}

/// Simulate a paste keystroke in the foreground application (combo insert step).
#[tauri::command]
pub async fn combo_simulate_paste(_app_handle: AppHandle) -> Result<(), String> {
    simulate_paste_for_app()
}

/// Return info about the previous foreground window (combo insert step).
#[tauri::command]
pub async fn combo_return_to_previous_window(
    state: State<'_, ShortcutGlobalState>,
) -> Result<ForegroundWindowInfo, String> {
    if let Some(window_info) = previous_window_snapshot(&state)? {
        #[cfg(windows)]
        {}

        Ok(window_info)
    } else {
        Err("No previous window information available".to_string())
    }
}

/// Perform a full combo insert: write multiple parts to clipboard and paste them sequentially.
///
/// Handles the full multi-part insert flow with template variable substitution,
/// clipboard write/paste sequencing, and post-paste window behavior restore.
#[tauri::command]
pub async fn combo_perform_insert(
    text: Option<String>,
    parts: Option<Vec<InsertPartInput>>,
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
    template_values: Option<HashMap<String, String>>,
) -> Result<CopyPasteResult, String> {
    tracing::debug!(context = "[combo_perform_insert]", stage = "clipboard_prepare", "Insert phase");

    track_err!(
        state,
        ensure_insert_session_available(&state, InsertSessionOwner::MainWindow)
    );
    let template_values = template_values.unwrap_or_default();
    tracing::debug!(context = %detect_insert_runtime_context(), "combo_perform_insert runtime context");

    // Obtain the previous window snapshot early so we can determine whether
    // the paste target is a terminal. This is needed to sanitize template
    // variable values before rendering (prevent \n injection in terminals).
    let previous_window_snapshot = track_err!(state, previous_window_snapshot(&state));
    let target_is_terminal = previous_window_snapshot
        .as_ref()
        .and_then(|w| w.window_handle.as_deref())
        .map(|h| crate::shortcut::foreground::is_terminal_target(Some(h)))
        .unwrap_or(false);
    let sanitized_values =
        crate::template::sanitize_template_values(&template_values, target_is_terminal);

    let op_started_at = std::time::Instant::now();
    let sequence_parts = track_err!(
        state,
        prepare_combo_insert_parts(text, parts, &sanitized_values)
    );

    let has_file_part = sequence_parts.iter().any(|part| part.is_file());
    let thresholds = get_insert_flow_thresholds(has_file_part);
    let mut timing = crate::performance::InsertTimingCollector::new(
        crate::performance::InsertFlowKind::Combo,
        has_file_part,
    );
    timing.op_started_at = op_started_at;

    let _session_guard = track_err!(
        state,
        begin_main_window_insert_guard(&state, &previous_window_snapshot)
    );

    tracing::debug!(context = "[combo_perform_insert]", stage = "focus_prepare", "Insert phase");
    let prepared_insert = track_err!(state, prepare_main_window_insert(
        &app_handle,
        &state,
        InsertFlowKind::Combo,
        has_file_part,
        "[combo_perform_insert]",
        FocusPreparationOptions {
            unsupported_focus_log: None,
            unconfirmed_focus_log:
                "[combo_perform_insert] Focus not confirmed before sequence paste, proceeding best-effort",
            stability_timeout_log: None,
            focus_stage_name: None,
        },
    )
    .await);
    timing.record_window_action(prepared_insert.window_action_started_at);
    timing.record_focus_restore(prepared_insert.focus_restore_started_at);

    tracing::debug!(context = "[combo_perform_insert]", stage = "paste", "Insert phase");
    let paste_dispatch_started_at = std::time::Instant::now();
    let paste_error = execute_insert_sequence(
        &sequence_parts,
        &app_handle,
        &state,
        "[combo_perform_insert]",
        "combo part",
        prepared_insert.focus_confirm_supported,
        crate::pi_trigger::load_auto_append_combo_space_from_db(&app_handle),
    )
    .await;
    timing.record_paste_dispatch(paste_dispatch_started_at);

    tracing::debug!(context = "[combo_perform_insert]", stage = "restore", "Insert phase");
    let post_paste_restore_started_at = std::time::Instant::now();
    prepared_insert
        .window_session
        .restore_if_needed(
            &app_handle,
            &state,
            thresholds.post_paste_restore_delay_ms,
            "[combo_perform_insert]",
        )
        .await;
    timing.record_post_paste_restore_wait(post_paste_restore_started_at);

    tracing::debug!(context = "[combo_perform_insert]", stage = "done", "Insert phase");

    let timing_outcome = match &paste_error {
        None => crate::performance::InsertOutcome::Success,
        Some(_) => crate::performance::InsertOutcome::ManualPaste,
    };
    let timing_event = timing.build(timing_outcome);
    crate::performance::emit_insert_timing(&app_handle, timing_event);

    match paste_error {
        None => Ok(build_insert_success_result()),
        Some(error) => {
            let paste_hotkey_mode = if crate::shortcut::foreground::is_foreground_terminal_app() {
                PasteHotkeyMode::CtrlShiftV
            } else {
                PasteHotkeyMode::Standard
            };
            let paste_hotkey_label = paste_hotkey_mode.effective_paste_label();
            Ok(build_manual_paste_result(format!(
                "Content copied to clipboard - please paste manually ({}). {}",
                paste_hotkey_label, error
            )))
        }
    }
}
