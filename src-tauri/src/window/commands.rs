use tauri::{AppHandle, Manager, State};

use crate::insert_session::{end_main_window_input_flow, ShortcutGlobalState};
use crate::window::{
    get_stored_window_behavior, restore_main_window_for_interaction, set_window_behavior_mode,
    SetWindowBehaviorInput, WindowBehaviorMode,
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

/// Toggle always on top state
#[tauri::command]
pub async fn toggle_always_on_top(app_handle: AppHandle) -> Result<bool, String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        let current = window.is_always_on_top().map_err(|e| e.to_string())?;
        let new_state = !current;

        window
            .set_always_on_top(new_state)
            .map_err(|e| e.to_string())?;

        // Update stored mode
        let new_mode = if new_state {
            WindowBehaviorMode::AlwaysOnTop
        } else {
            WindowBehaviorMode::Normal
        };
        set_window_behavior_mode(&app_handle, new_mode)?;

        Ok(new_state)
    } else {
        Ok(false)
    }
}
