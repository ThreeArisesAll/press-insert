use tauri::{AppHandle, Manager, State};

use crate::error::PressInsertError;
use crate::insert_session::{end_main_window_input_flow, ShortcutGlobalState};
use crate::window::{
    get_stored_window_behavior, restore_main_window_for_interaction, set_window_behavior_mode,
    SetWindowBehaviorInput,
};

/// Set window behavior mode
#[tauri::command]
pub async fn set_window_behavior(
    app_handle: AppHandle,
    input: SetWindowBehaviorInput,
) -> Result<String, PressInsertError> {
    let mode_str = input.mode.as_str().to_string();
    set_window_behavior_mode(&app_handle, input.mode)?;
    Ok(mode_str)
}

/// Get current window behavior mode
#[tauri::command]
pub async fn get_window_behavior(app_handle: AppHandle) -> Result<String, PressInsertError> {
    get_stored_window_behavior(&app_handle)
        .map(|mode| mode.as_str().to_string())
        .map_err(Into::into)
}

/// Show the main window
#[tauri::command]
pub async fn show_main_window(app_handle: AppHandle) -> Result<(), PressInsertError> {
    let shortcut_state: State<ShortcutGlobalState> = app_handle.state();
    let _transition = shortcut_state.lock_main_window_transition().await;
    restore_main_window_for_interaction(&app_handle, "[show_main_window]")?;
    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;
    if !window.is_visible().map_err(|error| error.to_string())?
        || window.is_minimized().map_err(|error| error.to_string())?
    {
        return Err("Main window did not become visible".into());
    }
    Ok(())
}

/// Hide the main window
#[tauri::command]
pub async fn hide_main_window(app_handle: AppHandle) -> Result<(), PressInsertError> {
    let shortcut_state: State<ShortcutGlobalState> = app_handle.state();
    let _transition = shortcut_state.lock_main_window_transition().await;
    if let Some(window) = app_handle.get_webview_window("main") {
        window.hide().map_err(|e| e.to_string())?;
        if window.is_visible().map_err(|error| error.to_string())? {
            return Err("Main window remained visible after hide".into());
        }
    }
    end_main_window_input_flow(shortcut_state.inner())?;
    Ok(())
}
