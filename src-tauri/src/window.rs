use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::insert_session::{end_main_window_input_flow, ShortcutGlobalState};

// ============================================================================
// Data Models
// ============================================================================

/// Window behavior mode
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum WindowBehaviorMode {
    /// Standard window behavior while visible
    Normal,
    /// Minimize button sends window to tray
    #[default]
    Minimize,
    /// Always stay on top of other windows
    AlwaysOnTop,
}

impl WindowBehaviorMode {
    /// Convert mode to its kebab-case string representation
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Minimize => "minimize",
            Self::AlwaysOnTop => "always-on-top",
        }
    }

    /// Parse kebab-case string to mode
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "normal" => Some(Self::Normal),
            "minimize" => Some(Self::Minimize),
            "always-on-top" => Some(Self::AlwaysOnTop),
            _ => None,
        }
    }
}

/// Input for setting window behavior
#[derive(Debug, Deserialize)]
pub struct SetWindowBehaviorInput {
    pub mode: String,
}

/// Current window state stored in app state
#[derive(Debug, Default)]
pub struct WindowState {
    pub behavior_mode: Mutex<WindowBehaviorMode>,
}

const WINDOW_BEHAVIOR_SETTING_KEY: &str = "window_behavior";

fn parse_persisted_window_behavior(value: &str) -> Option<WindowBehaviorMode> {
    WindowBehaviorMode::from_str(value)
        .or_else(|| serde_json::from_str::<WindowBehaviorMode>(value).ok())
}

fn should_close_to_tray(mode: &WindowBehaviorMode) -> bool {
    matches!(
        mode,
        WindowBehaviorMode::Normal | WindowBehaviorMode::Minimize | WindowBehaviorMode::AlwaysOnTop
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct StartupWindowPresentation {
    always_on_top: bool,
    visible: bool,
}

fn get_startup_window_presentation(
    mode: &WindowBehaviorMode,
    launch_in_background: bool,
) -> StartupWindowPresentation {
    StartupWindowPresentation {
        always_on_top: matches!(mode, WindowBehaviorMode::AlwaysOnTop),
        visible: !launch_in_background,
    }
}

// ============================================================================
// Window Management Functions
// ============================================================================

/// Apply window behavior based on the current mode
pub fn apply_window_behavior(
    app_handle: &AppHandle,
    mode: &WindowBehaviorMode,
) -> Result<(), String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        match mode {
            WindowBehaviorMode::Normal => {
                window.set_always_on_top(false).map_err(|e| e.to_string())?;
                window.show().map_err(|e| e.to_string())?;
            }
            WindowBehaviorMode::Minimize => {
                window.set_always_on_top(false).map_err(|e| e.to_string())?;
            }
            WindowBehaviorMode::AlwaysOnTop => {
                window.set_always_on_top(true).map_err(|e| e.to_string())?;
                window.show().map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// Restore and activate the main window for direct user interaction.
///
/// Sequence is always: `unminimize -> show -> focus`.
/// On Windows we additionally retry focus confirmation because foreground
/// activation can be temporarily denied during restore transitions.
pub fn restore_main_window_for_interaction(
    app_handle: &AppHandle,
    log_prefix: &str,
) -> Result<(), String> {
    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found".to_string())?;

    let _ = window.unminimize();
    window.show().map_err(|e| e.to_string())?;

    #[cfg(windows)]
    {
        const FOCUS_RETRY_COUNT: usize = 10;
        const FOCUS_RETRY_WAIT_MS: u64 = 35;
        const FOCUS_BOOST_START_ATTEMPT: usize = 4;
        const FOCUS_BOOST_SETTLE_MS: u64 = 20;
        let original_always_on_top = window.is_always_on_top().unwrap_or(false);
        let mut focus_boost_active = false;

        for attempt in 0..FOCUS_RETRY_COUNT {
            let _ = window.unminimize();
            let _ = window.show();

            if !original_always_on_top
                && !focus_boost_active
                && attempt >= FOCUS_BOOST_START_ATTEMPT
            {
                if let Err(error) = window.set_always_on_top(true) {
                    eprintln!(
                        "{} Failed to enable temporary always-on-top focus boost: {}",
                        log_prefix, error
                    );
                } else {
                    focus_boost_active = true;
                }
            }

            if let Err(error) = window.set_focus() {
                eprintln!("{} Failed to focus main window: {}", log_prefix, error);
            }

            match window.is_focused() {
                Ok(true) => {
                    if focus_boost_active {
                        std::thread::sleep(std::time::Duration::from_millis(FOCUS_BOOST_SETTLE_MS));
                        let _ = window.set_always_on_top(false);
                    }
                    return Ok(());
                }
                Ok(false) => {}
                Err(error) => {
                    eprintln!(
                        "{} Failed to query main window focus state: {}",
                        log_prefix, error
                    );
                }
            }

            if attempt + 1 < FOCUS_RETRY_COUNT {
                std::thread::sleep(std::time::Duration::from_millis(FOCUS_RETRY_WAIT_MS));
            }
        }

        if focus_boost_active {
            let _ = window.set_always_on_top(false);
        }

        eprintln!(
            "{} Main window focus not confirmed after restore retries",
            log_prefix
        );
        Ok(())
    }

    #[cfg(not(windows))]
    {
        if let Err(error) = window.set_focus() {
            eprintln!("{} Failed to focus main window: {}", log_prefix, error);
        }
        Ok(())
    }
}

/// Get the window behavior mode from state
pub fn get_stored_window_behavior(app_handle: &AppHandle) -> Result<WindowBehaviorMode, String> {
    let state: State<WindowState> = app_handle.state();
    let mode = state
        .behavior_mode
        .lock()
        .map_err(|e| format!("Failed to lock window state: {}", e))?;
    Ok(mode.clone())
}

/// Set and store window behavior mode
pub fn set_window_behavior_mode(
    app_handle: &AppHandle,
    mode: WindowBehaviorMode,
) -> Result<(), String> {
    // Update stored state
    let state: State<WindowState> = app_handle.state();
    {
        let mut current_mode = state
            .behavior_mode
            .lock()
            .map_err(|e| format!("Failed to lock window state: {}", e))?;
        *current_mode = mode.clone();
    }

    // Apply the behavior
    apply_window_behavior(app_handle, &mode)?;

    // Persist directly through the database state owned by the app.
    crate::database::with_database(app_handle, |db| {
        db.set_setting(crate::database::SetSettingInput {
            key: WINDOW_BEHAVIOR_SETTING_KEY.to_string(),
            value: mode.as_str().to_string(),
        })
        .map_err(|error| error.to_string())
    })?;

    Ok(())
}

// ============================================================================
// Tauri Commands
// ============================================================================

/// Set window behavior mode
#[tauri::command]
pub async fn set_window_behavior(
    app_handle: AppHandle,
    input: SetWindowBehaviorInput,
) -> Result<String, String> {
    let mode = WindowBehaviorMode::from_str(&input.mode)
        .ok_or("Invalid window behavior mode".to_string())?;

    set_window_behavior_mode(&app_handle, mode)?;

    // Emit event to frontend
    app_handle
        .emit("window-behavior-changed", &input.mode)
        .map_err(|e| e.to_string())?;
    Ok(input.mode)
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

// ============================================================================
// Tray Icon Management
// ============================================================================

/// Create tray icon with menu items
///
/// This function is now a wrapper that calls the tray module's
/// initialization. The actual implementation is in tray.rs.
fn create_tray_icon(app_handle: &AppHandle) -> Result<(), String> {
    // Tray is now initialized in main.rs setup via tray::init()
    // This function is kept for backward compatibility
    let _ = app_handle;
    Ok(())
}

// ============================================================================
// Initialization
// ============================================================================

/// Initialize window state from settings
pub fn init_window_state(app_handle: &AppHandle, launch_in_background: bool) -> Result<(), String> {
    // Initialize window state
    app_handle.manage(WindowState::default());

    // Load saved behavior mode from settings
    let saved_mode = crate::database::with_database(app_handle, |db| {
        db.get_setting(WINDOW_BEHAVIOR_SETTING_KEY)
            .map_err(|error| error.to_string())
    })?
    .as_deref()
    .and_then(parse_persisted_window_behavior)
    .unwrap_or(WindowBehaviorMode::Minimize);

    // Store initial window behavior in memory without re-writing database state.
    {
        let state: State<WindowState> = app_handle.state();
        let mut current_mode = state
            .behavior_mode
            .lock()
            .map_err(|e| format!("Failed to lock window state: {}", e))?;
        *current_mode = saved_mode.clone();
    }

    let startup_presentation = get_startup_window_presentation(&saved_mode, launch_in_background);
    if let Some(window) = app_handle.get_webview_window("main") {
        window
            .set_always_on_top(startup_presentation.always_on_top)
            .map_err(|e| e.to_string())?;

        if startup_presentation.visible {
            let _ = window.unminimize();
            window.show().map_err(|e| e.to_string())?;
        } else {
            window.hide().map_err(|e| e.to_string())?;
        }
    }

    // Create tray icon
    let _ = create_tray_icon(app_handle);

    // Setup window close event handler
    // In Tauri 2.0, we use the window's on_window_event method
    if let Some(window) = app_handle.get_webview_window("main") {
        let app_handle_clone = app_handle.clone();

        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let mode = get_stored_window_behavior(&app_handle_clone).unwrap_or_default();

                if should_close_to_tray(&mode) {
                    // Always send close action to tray instead of exiting the app.
                    api.prevent_close();
                    if let Some(w) = app_handle_clone.get_webview_window("main") {
                        let _ = w.hide();
                    }
                    let shortcut_state: State<ShortcutGlobalState> = app_handle_clone.state();
                    if let Err(error) = end_main_window_input_flow(shortcut_state.inner()) {
                        eprintln!(
                            "[window] Failed to clear main window input flow on tray close: {}",
                            error
                        );
                    }
                }
            }
        });
    }

    // Setup minimize-to-tray behavior for Windows
    #[cfg(target_os = "windows")]
    {
        if let Some(window) = app_handle.get_webview_window("main") {
            let app_handle_clone = app_handle.clone();
            let window_clone = window.clone();

            // Spawn a background task to periodically check window state
            // This is necessary because Tauri doesn't provide a direct minimize event
            // Note: This task runs for the app lifetime. The tokio runtime will clean it up
            // when the app exits, so we don't need explicit cancellation here.
            tauri::async_runtime::spawn(async move {
                let mut was_minimized = false;
                loop {
                    tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;

                    // Check if window still exists before proceeding
                    let app_handle = app_handle_clone.clone();
                    let window = app_handle.get_webview_window("main");
                    let window_clone = window.clone().unwrap_or_else(|| window_clone.clone());

                    // Get current behavior mode
                    let mode = get_stored_window_behavior(&app_handle_clone).unwrap_or_default();

                    if mode == WindowBehaviorMode::Minimize {
                        if let Ok(is_minimized) = window_clone.is_minimized() {
                            if is_minimized && !was_minimized {
                                // Window just got minimized
                                let _ = window_clone.hide();
                                was_minimized = true;
                            } else if !is_minimized {
                                was_minimized = false;
                            }
                        }
                    } else {
                        was_minimized = false;
                    }

                    // Exit loop if window was closed
                    if window.is_none() {
                        break;
                    }
                }
            });
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        get_startup_window_presentation, parse_persisted_window_behavior, should_close_to_tray,
        StartupWindowPresentation, WindowBehaviorMode,
    };

    #[test]
    fn default_window_behavior_mode_is_minimize() {
        assert_eq!(WindowBehaviorMode::default(), WindowBehaviorMode::Minimize);
    }

    #[test]
    fn parse_window_behavior_mode_from_str() {
        assert_eq!(
            WindowBehaviorMode::from_str("normal"),
            Some(WindowBehaviorMode::Normal)
        );
        assert_eq!(
            WindowBehaviorMode::from_str("minimize"),
            Some(WindowBehaviorMode::Minimize)
        );
        assert_eq!(
            WindowBehaviorMode::from_str("always-on-top"),
            Some(WindowBehaviorMode::AlwaysOnTop)
        );
        assert_eq!(WindowBehaviorMode::from_str("invalid"), None);
    }

    #[test]
    fn window_behavior_mode_as_str_matches_serialized_value() {
        assert_eq!(WindowBehaviorMode::Normal.as_str(), "normal");
        assert_eq!(WindowBehaviorMode::Minimize.as_str(), "minimize");
        assert_eq!(WindowBehaviorMode::AlwaysOnTop.as_str(), "always-on-top");
    }

    #[test]
    fn parse_persisted_window_behavior_accepts_plain_strings() {
        assert_eq!(
            parse_persisted_window_behavior("normal"),
            Some(WindowBehaviorMode::Normal)
        );
        assert_eq!(
            parse_persisted_window_behavior("minimize"),
            Some(WindowBehaviorMode::Minimize)
        );
        assert_eq!(
            parse_persisted_window_behavior("always-on-top"),
            Some(WindowBehaviorMode::AlwaysOnTop)
        );
    }

    #[test]
    fn parse_persisted_window_behavior_accepts_legacy_json_strings() {
        assert_eq!(
            parse_persisted_window_behavior("\"normal\""),
            Some(WindowBehaviorMode::Normal)
        );
        assert_eq!(
            parse_persisted_window_behavior("\"always-on-top\""),
            Some(WindowBehaviorMode::AlwaysOnTop)
        );
    }

    #[test]
    fn close_action_is_minimize_to_tray_for_all_window_modes() {
        assert!(should_close_to_tray(&WindowBehaviorMode::Normal));
        assert!(should_close_to_tray(&WindowBehaviorMode::Minimize));
        assert!(should_close_to_tray(&WindowBehaviorMode::AlwaysOnTop));
    }

    #[test]
    fn startup_window_presentation_hides_background_launches() {
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::Minimize, true),
            StartupWindowPresentation {
                always_on_top: false,
                visible: false,
            }
        );
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::AlwaysOnTop, true),
            StartupWindowPresentation {
                always_on_top: true,
                visible: false,
            }
        );
    }

    #[test]
    fn startup_window_presentation_shows_interactive_launches_once() {
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::Normal, false),
            StartupWindowPresentation {
                always_on_top: false,
                visible: true,
            }
        );
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::Minimize, false),
            StartupWindowPresentation {
                always_on_top: false,
                visible: true,
            }
        );
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::AlwaysOnTop, false),
            StartupWindowPresentation {
                always_on_top: true,
                visible: true,
            }
        );
    }
}
