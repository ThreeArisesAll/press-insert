//! Tauri command handlers for the shortcut (insert) subsystem.
//!
//! Exposes the public IPC surface:
//! * [`register_insert_shortcut`] / [`unregister_insert_shortcut`] — manage the
//!   global Insert key hotkey.
//! * [`show_insert_window`] / [`hide_insert_window`] — control the quick-insert
//!   popup.
//! * [`multi_token_perform_insert`] — orchestrate the multi-part multi-token insert flow
//!   (write clipboard parts → simulate paste → restore focus).

use crate::error::PressInsertError;
use crate::insert_session::{
    end_main_window_input_flow, InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState,
};
use crate::shortcut::foreground::{
    get_foreground_window_info_internal, update_target_application_from_observed,
};
use crate::shortcut::insert_flow::{
    activate_main_window_input_flow, execute_insert_transaction, prepare_main_window_insert,
    InsertExecutionLifecycle, InsertSequenceError, InsertTransactionRequest, InsertWindowSession,
};
use crate::shortcut::types::{
    prepare_multi_token_insert_parts, CopyPasteResult, FocusAnchorContext, InsertPartInput,
};
use crate::ErrorContext;
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{
    GlobalShortcutExt, Modifiers, Shortcut, ShortcutEvent, ShortcutState,
};

struct MainWindowInsertLifecycle<'a> {
    app_handle: &'a AppHandle,
    window_session: InsertWindowSession,
}

impl InsertExecutionLifecycle for MainWindowInsertLifecycle<'_> {
    async fn prepare(&mut self) -> Result<(), InsertSequenceError> {
        Ok(())
    }

    async fn finalize(self, post_paste_restore_delay_ms: u64) {
        tracing::debug!(
            context = "[multi_token_perform_insert]",
            stage = "restore",
            "Insert phase"
        );
        self.window_session
            .restore_if_needed(
                self.app_handle,
                post_paste_restore_delay_ms,
                "[multi_token_perform_insert]",
            )
            .await;
    }
}

/// Ctrl+Alt+I (⌃⌥I) — alternative trigger for keyboards without an Insert key.
///
/// Only registered on non-macOS platforms (see [`register_insert_shortcut`]).
/// On macOS the equivalent (⌘⌥I) is handled by `rdev::grab` in
/// `pi_trigger/macos_impl.rs`, because Carbon's `RegisterEventHotKey` does not
/// deliver events on macOS 26+ in a Tauri context.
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

/// Shared `on_shortcut` handler: emit `INSERT_KEY_PRESSED` on key press.
fn emit_insert_pressed(app: &AppHandle, _shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state == ShortcutState::Pressed {
        if let Err(e) = app.emit(crate::events::INSERT_KEY_PRESSED, ()) {
            tracing::error!(error = %e, "Failed to emit insert_key_pressed event");
        }
    }
}

/// Register the Insert key and Ctrl+Alt+I global shortcuts.
#[tauri::command]
pub async fn register_insert_shortcut(app_handle: AppHandle) -> Result<bool, PressInsertError> {
    let shortcut_manager = app_handle.global_shortcut();

    // Register Insert key shortcut
    let insert_shortcut = insert_key_shortcut();
    if shortcut_manager.is_registered(insert_shortcut) {
        tracing::warn!("Insert key shortcut already registered, skipping");
    } else {
        shortcut_manager
            .on_shortcut(insert_shortcut, emit_insert_pressed)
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
                .on_shortcut(ctrl_alt_i, emit_insert_pressed)
                .context("Failed to register Ctrl+Alt+I shortcut")?;
            tracing::info!("Ctrl+Alt+I shortcut registered successfully");
        }
    }

    Ok(true)
}

/// Unregister the Insert key and Ctrl+Alt+I global shortcuts.
#[tauri::command]
pub async fn unregister_insert_shortcut(app_handle: AppHandle) -> Result<bool, PressInsertError> {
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
) -> Result<(), PressInsertError> {
    tracing::info!("Starting show_insert_window operation");
    let _transition = state.lock_main_window_transition().await;
    let observed_foreground = get_foreground_window_info_internal();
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

    activate_main_window_input_flow(&state, || -> Result<(), String> {
        let foreground_info = update_target_application_from_observed(
            &state,
            observed_foreground,
            "[show_insert_window]",
        )?;
        tracing::debug!(title = ?foreground_info.window_title, "Target application captured");
        if should_always_on_top {
            window
                .set_always_on_top(true)
                .context("Failed to set always on top")?;
        }
        crate::window::restore_main_window_for_interaction(&app_handle, "[show_insert_window]")?;

        Ok(())
    })?;

    // Native show/restore is queued on the UI thread. These getters confirm
    // the transition after the flow has committed, so a failed observation
    // cannot release a window that may already be visible.
    if !window
        .is_visible()
        .context("Failed to confirm main window visibility")?
    {
        end_main_window_input_flow(&state)?;
        return Err("Main window did not become visible".into());
    }
    if window
        .is_minimized()
        .context("Failed to confirm main window restore")?
    {
        end_main_window_input_flow(&state)?;
        return Err("Main window remained minimized".into());
    }

    tracing::info!("Window shown successfully");

    Ok(())
}

/// Hide the insert window according to the current behavior mode (minimize/hide/always-on-top).
#[tauri::command]
pub async fn hide_insert_window(
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
) -> Result<bool, PressInsertError> {
    let _transition = state.lock_main_window_transition().await;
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

    let did_hide = match behavior_mode {
        crate::window::WindowBehaviorMode::Normal => {
            tracing::info!("Minimizing window to taskbar");
            window.minimize().context("Failed to minimize window")?;
            if !window
                .is_minimized()
                .context("Failed to confirm main window minimize")?
            {
                return Err("Main window did not minimize".into());
            }
            tracing::info!("Window minimized to taskbar");
            true
        }
        crate::window::WindowBehaviorMode::Minimize => {
            tracing::info!("Hiding window to tray");
            window.hide().context("Failed to hide window")?;
            if window
                .is_visible()
                .context("Failed to confirm main window hide")?
            {
                return Err("Main window remained visible after hide".into());
            }
            tracing::info!("Window hidden to tray");
            true
        }
        crate::window::WindowBehaviorMode::AlwaysOnTop => {
            tracing::warn!("Called in always-on-top mode, skipping hide");
            false
        }
    };

    if did_hide {
        end_main_window_input_flow(&state)?;
    }

    Ok(did_hide)
}

/// Get the focus anchor context (rect + monitor work area) from the target application.
#[tauri::command]
pub async fn get_insert_target_focus_anchor_context(
    state: State<'_, ShortcutGlobalState>,
) -> Result<Option<FocusAnchorContext>, PressInsertError> {
    let target_application = state.target_application_snapshot();

    #[cfg(any(windows, target_os = "macos"))]
    {
        use crate::shortcut::foreground::{
            get_focus_anchor_rect_from_handle, get_monitor_work_area_from_handle,
        };
        let Some(window) = target_application else {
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

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = target_application;
        Ok(None)
    }
}

/// Perform a full multi token insert: write multiple parts to clipboard and paste them sequentially.
///
/// Handles the full multi-part insert flow with template variable substitution,
/// clipboard write/paste sequencing, and post-paste window behavior restore.
#[tauri::command]
pub async fn multi_token_perform_insert(
    parts: Vec<InsertPartInput>,
    separator: String,
    sentence_end: String,
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
    template_values: Option<HashMap<String, String>>,
) -> Result<CopyPasteResult, PressInsertError> {
    tracing::debug!(
        context = "[multi_token_perform_insert]",
        stage = "clipboard_prepare",
        "Insert phase"
    );

    let template_values = template_values.unwrap_or_default();
    tracing::debug!(
        context = std::env::consts::OS,
        "multi_token_perform_insert runtime context"
    );

    crate::shortcut::refresh_desktop_e2e_target(&state);

    let (_session_guard, target_application_snapshot) = InsertSessionGuard::new_with_target(
        &state,
        InsertSessionOwner::MainWindow,
    )
    .map_err(|error| {
        tracing::warn!(context = "[multi_token_perform_insert]", %error, "Insert stage failed");
        error
    })?;

    // Freeze the most recently activated external application for terminal
    // detection, session ownership, focus restoration, and every paste part.
    // The native foreground tracker ignores PressInsert activations, so this
    // remains the user's destination even though a card/menu/key handler runs
    // while the main window is foreground.
    let target_application =
        crate::shortcut::foreground::validate_insert_target(target_application_snapshot.as_ref())
            .map_err(|error| {
            tracing::warn!(
                context = "[multi_token_perform_insert]",
                error = %error,
                "Insert stage failed"
            );
            error
        })?;
    let target_is_terminal = target_application_snapshot
        .as_ref()
        .and_then(|w| w.window_handle.as_deref())
        .map(|h| crate::shortcut::foreground::is_terminal_target(Some(h)))
        .unwrap_or(true);
    let sanitized_values =
        crate::template::sanitize_template_values(&template_values, target_is_terminal);

    let sequence_parts = prepare_multi_token_insert_parts(parts, &sanitized_values)
        .map_err(|e| {
            tracing::warn!(context = "[multi_token_perform_insert]", error = %e, "Insert stage failed");
            e
        })?;

    let has_file_part = sequence_parts.iter().any(|part| part.is_file());

    tracing::debug!(
        context = "[multi_token_perform_insert]",
        stage = "focus_prepare",
        "Insert phase"
    );
    let window_session = {
        let _transition = state.lock_main_window_transition().await;
        let window_session = prepare_main_window_insert(
            &app_handle,
            target_application,
            has_file_part,
            "[multi_token_perform_insert]",
        )
        .await
        .map_err(|e| {
            tracing::warn!(context = "[multi_token_perform_insert]", error = %e, "Insert stage failed");
            e
        })?;

        // The input window is now hidden or minimized. The execution guard keeps
        // the claim through paste and cleanup after the window reservation ends.
        end_main_window_input_flow(&state)?;
        window_session
    };

    tracing::debug!(
        context = "[multi_token_perform_insert]",
        stage = "paste",
        "Insert phase"
    );
    let insert_result = execute_insert_transaction(
        &app_handle,
        MainWindowInsertLifecycle {
            app_handle: &app_handle,
            window_session,
        },
        InsertTransactionRequest {
            sequence_parts: &sequence_parts,
            target_application: Some(target_application),
            log_prefix: "[multi_token_perform_insert]",
            error_part_label: "multi token part",
            separator: &separator,
            sentence_end: &sentence_end,
        },
    )
    .await;

    tracing::debug!(
        context = "[multi_token_perform_insert]",
        stage = "done",
        "Insert phase"
    );

    match insert_result {
        Ok(()) => Ok(CopyPasteResult {
            success: true,
            message: "Content inserted successfully".to_string(),
        }),
        Err(error) => Err(error.to_string().into()),
    }
}
