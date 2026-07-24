use tauri::{AppHandle, Manager, State};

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
) -> Result<String, String> {
    let mode_str = input.mode.as_str().to_string();
    set_window_behavior_mode(&app_handle, input.mode)?;
    Ok(mode_str)
}

/// Get current window behavior mode
#[tauri::command]
pub async fn get_window_behavior(app_handle: AppHandle) -> Result<String, String> {
    get_stored_window_behavior(&app_handle).map(|mode| mode.as_str().to_string())
}

/// Show the main window
#[tauri::command]
pub async fn show_main_window(app_handle: AppHandle) -> Result<(), String> {
    restore_main_window_for_interaction(&app_handle, "[show_main_window]")
}

/// Hide the main window
#[tauri::command]
pub async fn hide_main_window(app_handle: AppHandle) -> Result<(), String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        window.hide().map_err(|e| e.to_string())?;
    }
    let shortcut_state: State<ShortcutGlobalState> = app_handle.state();
    end_main_window_input_flow(shortcut_state.inner())?;
    Ok(())
}
