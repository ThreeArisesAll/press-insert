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
use crate::shortcut::clipboard_ops::{copy_to_clipboard_internal, ClipboardMonitoringPauseGuard};
use crate::shortcut::foreground::{
    get_foreground_window_info_internal, previous_window_snapshot,
    update_previous_window_from_observed,
};
use crate::shortcut::insert_flow::{
    activate_main_window_input_flow, begin_main_window_insert_guard, execute_insert_sequence,
    log_stage_timing, prepare_main_window_insert,
};
use crate::shortcut::paste::{load_paste_hotkey_mode_from_db, simulate_paste_for_app};
use crate::shortcut::types::{
    build_insert_success_result, build_manual_paste_result, detect_insert_runtime_context,
    get_insert_flow_thresholds, prepare_combo_insert_parts,
    prepare_insert_part_from_content, should_skip_insert_part_copy_error,
    should_skip_media_prepare_error, ClipboardWriteMode, CopyPasteResult, FocusAnchorContext,
    FocusAnchorRect, FocusPreparationOptions, InsertFlowKind, InsertPartInput,
};
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use crate::ErrorContext;

/// Propagate `Result::Err` through the coordinator's error state before returning.
macro_rules! track_err {
    ($state:expr, $expr:expr) => {
        match $expr {
            Ok(val) => val,
            Err(e) => {
                $state.coordinator.error(&e);
                return Err(e);
            }
        }
    };
}

/// Ctrl+Alt+I shortcut (macOS: Ctrl+Option+I, Windows: Ctrl+Alt+I)
/// Provides an alternative trigger for devices without an Insert key (e.g. MacBook keyboards).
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

    // Register Ctrl+Alt+I shortcut (alternative for keyboards without Insert key)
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
            window
                .minimize()
                .context("Failed to minimize window")?;
            tracing::info!("Window minimized to taskbar");
        }
        crate::window::WindowBehaviorMode::Minimize => {
            tracing::info!("Hiding window to tray");
            window
                .hide()
                .context("Failed to hide window")?;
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
/// Handles the full single-insert flow: clipboard write, focus restore, paste simulation,
/// and post-paste window behavior restore. Returns success or a manual-paste fallback message.
#[tauri::command]
pub async fn copy_and_paste_content(
    app_handle: AppHandle,
    content_id: i64,
    state: State<'_, ShortcutGlobalState>,
    template_values: Option<HashMap<String, String>>,
) -> Result<CopyPasteResult, String> {
    tracing::info!("Starting copy_and_paste operation");
    tracing::debug!(content_id = content_id, "copy_and_paste_content starting");
    state.coordinator.begin_clipboard_prepare();

    track_err!(state, ensure_insert_session_available(&state, InsertSessionOwner::MainWindow));
    tracing::debug!(context = %detect_insert_runtime_context(), "Runtime context");
    let op_started_at = std::time::Instant::now();
    let mut timing = crate::performance::InsertTimingCollector::new(
        crate::performance::InsertFlowKind::Single,
        false,
    );
    timing.op_started_at = op_started_at;
    let _clipboard_monitor_guard = ClipboardMonitoringPauseGuard::pause(&app_handle, "[copy_and_paste_content]");

    let previous_window_snapshot = track_err!(state, previous_window_snapshot(&state));
    if let Some(previous_window) = previous_window_snapshot.as_ref() {
        tracing::debug!(
            title = ?previous_window.window_title,
            handle = ?previous_window.window_handle,
            "Previous target window snapshot"
        );
    } else {
        tracing::warn!("Previous target window snapshot is empty");
    }
    let _session_guard = track_err!(state, begin_main_window_insert_guard(&state, &previous_window_snapshot));

    let content = track_err!(state, crate::services::get_content(&app_handle, content_id));

    let template_values = template_values.unwrap_or_default();
    tracing::debug!(content_type = %content.content_type, "Content type");

    let insert_part = match prepare_insert_part_from_content(&content, &template_values) {
        Ok(part) => part,
        Err(error) => {
            if should_skip_media_prepare_error(content.content_type, &error) {
                tracing::warn!(
                    content_id = content_id,
                    content_type = %content.content_type,
                    error = %error,
                    "Skipping content due to unavailable media payload"
                );
                state.coordinator.reset_to_idle();
                return Ok(build_insert_success_result());
            }
            state.coordinator.error(&error);
            return Err(error);
        }
    };
    let is_file_content = insert_part.is_file();
    let thresholds = get_insert_flow_thresholds(is_file_content);
    timing.is_file_content = is_file_content;

    let clipboard_write_started_at = std::time::Instant::now();
    let clipboard_mode =
        match crate::shortcut::clipboard_ops::copy_insert_part_to_clipboard_with_mode(&insert_part)
        {
            Ok(mode) => mode,
            Err(error) => {
                if should_skip_insert_part_copy_error(&insert_part, &error) {
                    tracing::warn!(
                        content_id = content_id,
                        content_type = %content.content_type,
                        error = %error,
                        "Skipping content due to clipboard copy error"
                    );
                    state.coordinator.reset_to_idle();
                    return Ok(build_insert_success_result());
                }
                state.coordinator.error(&format!("Failed to copy to clipboard: {}", error));
                return Err(format!("Failed to copy to clipboard: {}", error));
            }
        };
    let clipboard_strategy = match clipboard_mode {
        ClipboardWriteMode::Text => "text clipboard",
        ClipboardWriteMode::FileList => "file-list clipboard",
    };
    tracing::debug!(
        strategy = clipboard_strategy,
        content_type = %content.content_type,
        "Clipboard payload strategy"
    );
    tracing::info!("Content copied to clipboard");
    state.coordinator.begin_clipboard_wait();
    log_stage_timing(
        "[copy_and_paste_content]",
        "clipboard_write",
        clipboard_write_started_at,
    );
    timing.record_clipboard_write(clipboard_write_started_at);

    let clipboard_ready_started_at = std::time::Instant::now();
    let clipboard_ready = crate::shortcut::clipboard_ops::wait_for_insert_part_clipboard_ready(
        &insert_part,
        clipboard_mode.uses_file_list_readiness(),
        thresholds,
    )
    .await;
    if !clipboard_ready {
        tracing::warn!("Clipboard readiness not confirmed within timeout, continuing with fallback");
    }
    log_stage_timing(
        "[copy_and_paste_content]",
        "clipboard_ready_wait",
        clipboard_ready_started_at,
    );
    timing.record_clipboard_ready_wait(clipboard_ready_started_at);

    state.coordinator.begin_focus_prepare();
    let prepared_insert = track_err!(state, prepare_main_window_insert(
        &app_handle,
        &state,
        InsertFlowKind::Single,
        is_file_content,
        "[copy_and_paste_content]",
        FocusPreparationOptions {
            unsupported_focus_log: Some(
                "[copy_and_paste_content] Focus confirmation unsupported for current platform/session, using fallback wait",
            ),
            unconfirmed_focus_log:
                "[copy_and_paste_content] Focus not confirmed before paste, proceeding as best effort",
            stability_timeout_log: Some(
                "[copy_and_paste_content] Focus stability window timed out for image payload, continuing",
            ),
            focus_stage_name: Some("focus_restore"),
        },
    )
    .await);
    timing.record_window_action(prepared_insert.window_action_started_at);
    timing.record_focus_restore(prepared_insert.focus_restore_started_at);

    state.coordinator.begin_inserting();
    tracing::info!("Simulating paste");
    let paste_stage_started_at = std::time::Instant::now();

    #[cfg(windows)]
    if matches!(
        prepared_insert.window_session.behavior_mode(),
        crate::window::WindowBehaviorMode::AlwaysOnTop
    ) {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        unsafe {
            let current_foreground = GetForegroundWindow();
            tracing::debug!(hwnd = ?current_foreground, "Current foreground window before paste");
        }
    }

    let paste_hotkey_mode = load_paste_hotkey_mode_from_db(&app_handle);
    let paste_hotkey_label = paste_hotkey_mode.effective_paste_label();
    let payload_label = match clipboard_mode {
        ClipboardWriteMode::Text => "text clipboard",
        ClipboardWriteMode::FileList => "file-list clipboard",
    };
    tracing::debug!(
        paste_strategy = paste_hotkey_label,
        payload = payload_label,
        "Paste strategy"
    );
    let paste_result = crate::shortcut::paste::simulate_paste_internal(paste_hotkey_mode);

    tracing::info!("Paste completed");
    log_stage_timing(
        "[copy_and_paste_content]",
        "paste_dispatch",
        paste_stage_started_at,
    );
    timing.record_paste_dispatch(paste_stage_started_at);

    state.coordinator.begin_restoring();
    let post_paste_restore_started_at = std::time::Instant::now();
    prepared_insert
        .window_session
        .restore_if_needed(
            &app_handle,
            &state,
            thresholds.post_paste_restore_delay_ms,
            "[copy_and_paste_content]",
        )
        .await;
    timing.record_post_paste_restore_wait(post_paste_restore_started_at);

    state.coordinator.reset_to_idle();

    let timing_outcome = match &paste_result {
        Ok(_) => crate::performance::InsertOutcome::Success,
        Err(_) => crate::performance::InsertOutcome::ManualPaste,
    };
    let timing_event = timing.build(timing_outcome);
    crate::performance::emit_insert_timing(&app_handle, timing_event);

    match paste_result {
        Ok(_) => {
            log_stage_timing("[copy_and_paste_content]", "total", op_started_at);
            Ok(build_insert_success_result())
        }
        Err(e) => {
            log_stage_timing("[copy_and_paste_content]", "total", op_started_at);
            Ok(build_manual_paste_result(format!(
                    "\u{5df2}\u{590d}\u{5236}\u{5230}\u{526a}\u{8d34}\u{677f}\u{ff0c}\u{8bf7}\u{624b}\u{52a8}\u{4f7f}\u{7528} {} \u{7c98}\u{8d34}\u{3002} ({})",
                    paste_hotkey_label,
                    e
                )))
        }
    }
}

/// Write text to the system clipboard (combo insert step).
#[tauri::command]
pub async fn combo_write_clipboard(text: String) -> Result<(), String> {
    copy_to_clipboard_internal(&text)
}

/// Simulate a paste keystroke in the foreground application (combo insert step).
#[tauri::command]
pub async fn combo_simulate_paste(app_handle: AppHandle) -> Result<(), String> {
    simulate_paste_for_app(&app_handle)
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
    state.coordinator.begin_clipboard_prepare();

    track_err!(state, ensure_insert_session_available(&state, InsertSessionOwner::MainWindow));
    let template_values = template_values.unwrap_or_default();
    tracing::debug!(context = %detect_insert_runtime_context(), "combo_perform_insert runtime context");

    let op_started_at = std::time::Instant::now();
    let sequence_parts = track_err!(state, prepare_combo_insert_parts(text, parts, &template_values));

    let has_file_part = sequence_parts.iter().any(|part| part.is_file());
    let thresholds = get_insert_flow_thresholds(has_file_part);
    let mut timing = crate::performance::InsertTimingCollector::new(
        crate::performance::InsertFlowKind::Combo,
        has_file_part,
    );
    timing.op_started_at = op_started_at;

    let previous_window_snapshot = track_err!(state, previous_window_snapshot(&state));
    let _session_guard = track_err!(state, begin_main_window_insert_guard(&state, &previous_window_snapshot));

    state.coordinator.begin_focus_prepare();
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

    state.coordinator.begin_inserting();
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

    state.coordinator.begin_restoring();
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

    state.coordinator.reset_to_idle();

    let timing_outcome = match &paste_error {
        None => crate::performance::InsertOutcome::Success,
        Some(_) => crate::performance::InsertOutcome::ManualPaste,
    };
    let timing_event = timing.build(timing_outcome);
    crate::performance::emit_insert_timing(&app_handle, timing_event);

    match paste_error {
        None => Ok(build_insert_success_result()),
        Some(error) => {
            let paste_hotkey_mode = load_paste_hotkey_mode_from_db(&app_handle);
            let paste_hotkey_label = paste_hotkey_mode.effective_paste_label();
            Ok(build_manual_paste_result(format!(
                "Content copied to clipboard - please paste manually ({}). {}",
                paste_hotkey_label, error
            )))
        }
    }
}
