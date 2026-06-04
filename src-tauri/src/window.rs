use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow};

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
    pub mode: WindowBehaviorMode,
}

/// Current window state stored in app state
#[derive(Debug, Default)]
pub struct WindowState {
    pub behavior_mode: Mutex<WindowBehaviorMode>,
}

const WINDOW_BEHAVIOR_SETTING_KEY: &str = "window_behavior";
const WINDOW_GEOMETRY_SETTING_KEY: &str = "window_geometry";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct PersistedWindowGeometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct MonitorBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

fn parse_persisted_window_behavior(value: &str) -> Option<WindowBehaviorMode> {
    WindowBehaviorMode::from_str(value)
        .or_else(|| serde_json::from_str::<WindowBehaviorMode>(value).ok())
}

fn parse_persisted_window_geometry(value: &str) -> Option<PersistedWindowGeometry> {
    serde_json::from_str::<PersistedWindowGeometry>(value).ok()
}

static IS_QUITTING: AtomicBool = AtomicBool::new(false);

/// Signal that the app is quitting. When this is set, CloseRequested will allow
/// the window to close normally instead of hiding to tray — required for
/// NSApp.terminate() to complete without hanging on macOS.
pub fn set_quitting() {
    IS_QUITTING.store(true, Ordering::SeqCst);
}

fn should_close_to_tray(_mode: &WindowBehaviorMode) -> bool {
    // Every existing mode closes to tray. When adding a variant that should NOT
    // close to tray, change this to an explicit match so the compiler enforces
    // the decision for each variant.
    true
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

fn capture_window_geometry(window: &WebviewWindow) -> Result<PersistedWindowGeometry, String> {
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;

    Ok(PersistedWindowGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    })
}

fn get_monitor_bounds(window: &WebviewWindow) -> Result<Vec<MonitorBounds>, String> {
    window
        .available_monitors()
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            Ok(MonitorBounds {
                x: position.x,
                y: position.y,
                width: size.width,
                height: size.height,
            })
        })
        .collect()
}

fn is_window_geometry_within_monitor(
    geometry: &PersistedWindowGeometry,
    monitor: &MonitorBounds,
) -> bool {
    if geometry.width == 0 || geometry.height == 0 || monitor.width == 0 || monitor.height == 0 {
        return false;
    }

    let right = geometry.x as i64 + geometry.width as i64;
    let bottom = geometry.y as i64 + geometry.height as i64;
    let monitor_right = monitor.x as i64 + monitor.width as i64;
    let monitor_bottom = monitor.y as i64 + monitor.height as i64;

    geometry.x as i64 >= monitor.x as i64
        && geometry.y as i64 >= monitor.y as i64
        && right <= monitor_right
        && bottom <= monitor_bottom
}

fn should_restore_window_geometry(
    geometry: &PersistedWindowGeometry,
    monitors: &[MonitorBounds],
) -> bool {
    monitors
        .iter()
        .any(|monitor| is_window_geometry_within_monitor(geometry, monitor))
}

fn restore_window_geometry(
    window: &WebviewWindow,
    geometry: &PersistedWindowGeometry,
) -> Result<(), String> {
    window
        .set_size(PhysicalSize::new(geometry.width, geometry.height))
        .map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(geometry.x, geometry.y))
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn get_saved_window_geometry(
    app_handle: &AppHandle,
) -> Result<Option<PersistedWindowGeometry>, String> {
    crate::database::with_database(app_handle, |db| {
        db.get_setting(WINDOW_GEOMETRY_SETTING_KEY)
            .map_err(|error| error.to_string())
    })
    .map(|value| value.as_deref().and_then(parse_persisted_window_geometry))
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
        window
            .set_always_on_top(matches!(mode, WindowBehaviorMode::AlwaysOnTop))
            .map_err(|e| e.to_string())?;
        if !matches!(mode, WindowBehaviorMode::Minimize) {
            window.show().map_err(|e| e.to_string())?;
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
            if window.is_minimized().unwrap_or(false) {
                let _ = window.unminimize();
            }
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
                        if let Err(e) = window.set_always_on_top(false) {
                            eprintln!(
                                "{} Failed to revert always-on-top after focus boost: {}",
                                log_prefix, e
                            );
                        }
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
            if let Err(e) = window.set_always_on_top(false) {
                eprintln!(
                    "{} Failed to revert always-on-top after focus boost timeout: {}",
                    log_prefix, e
                );
            }
        }

        eprintln!(
            "{} Main window focus not confirmed after restore retries",
            log_prefix
        );
        Ok(())
    }

    #[cfg(not(windows))]
    {
        const FOCUS_RETRY_COUNT: usize = 10;
        const FOCUS_RETRY_WAIT_MS: u64 = 35;
        const FOCUS_BOOST_START_ATTEMPT: usize = 4;
        const FOCUS_BOOST_SETTLE_MS: u64 = 20;
        let original_always_on_top = window.is_always_on_top().unwrap_or(false);
        let mut focus_boost_active = false;

        for attempt in 0..FOCUS_RETRY_COUNT {
            if window.is_minimized().unwrap_or(false) {
                let _ = window.unminimize();
            }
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
                        if let Err(e) = window.set_always_on_top(false) {
                            eprintln!(
                                "{} Failed to revert always-on-top after focus boost: {}",
                                log_prefix, e
                            );
                        }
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
            if let Err(e) = window.set_always_on_top(false) {
                eprintln!(
                    "{} Failed to revert always-on-top after focus boost timeout: {}",
                    log_prefix, e
                );
            }
        }

        eprintln!(
            "{} Main window focus not confirmed after restore retries",
            log_prefix
        );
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
    let state: State<WindowState> = app_handle.state();
    {
        let mut current_mode = state
            .behavior_mode
            .lock()
            .map_err(|e| format!("Failed to lock window state: {}", e))?;
        *current_mode = mode.clone();
    }

    apply_window_behavior(app_handle, &mode)?;

    crate::database::with_database(app_handle, |db| {
        db.set_setting(crate::database::SetSettingInput {
            key: WINDOW_BEHAVIOR_SETTING_KEY.to_string(),
            value: mode.as_str().to_string(),
        })
        .map_err(|error| error.to_string())
    })?;

    crate::tray::update_tray_tooltip(app_handle, &mode);

    app_handle
        .emit("window-behavior-changed", mode.as_str())
        .map_err(|e| e.to_string())?;

    Ok(())
}

pub fn persist_main_window_geometry(app_handle: &AppHandle) -> Result<(), String> {
    let Some(window) = app_handle.get_webview_window("main") else {
        return Ok(());
    };

    let geometry = capture_window_geometry(&window)?;
    let serialized = serde_json::to_string(&geometry).map_err(|e| e.to_string())?;

    crate::database::with_database(app_handle, |db| {
        db.set_setting(crate::database::SetSettingInput {
            key: WINDOW_GEOMETRY_SETTING_KEY.to_string(),
            value: serialized,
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

// ============================================================================
// Tray Icon Management
// ============================================================================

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
        if let Some(saved_geometry) = get_saved_window_geometry(app_handle)? {
            let monitor_bounds = get_monitor_bounds(&window)?;
            if should_restore_window_geometry(&saved_geometry, &monitor_bounds) {
                restore_window_geometry(&window, &saved_geometry)?;
            }
        }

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

    // Setup window close event handler
    // In Tauri 2.0, we use the window's on_window_event method
    if let Some(window) = app_handle.get_webview_window("main") {
        let app_handle_clone = app_handle.clone();

        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // During quit (e.g. NSApp.terminate()), let the window close
                // normally so Cocoa's termination sequence can complete.
                if IS_QUITTING.load(Ordering::SeqCst) {
                    return;
                }

                let mode = get_stored_window_behavior(&app_handle_clone).unwrap_or_default();

                if should_close_to_tray(&mode) {
                    // Always send close action to tray instead of exiting the app.
                    api.prevent_close();
                    if let Some(w) = app_handle_clone.get_webview_window("main") {
                        // For non-AlwaysOnTop modes, disable always-on-top so the
                        // window does not stay topmost while hidden in the tray.
                        // AlwaysOnTop mode preserves its flag since topmost is
                        // the expected behavior when the window is shown again.
                        if mode != WindowBehaviorMode::AlwaysOnTop {
                            if let Err(e) = w.set_always_on_top(false) {
                                eprintln!(
                                    "[window] Failed to disable always-on-top on close-to-tray: {}",
                                    e
                                );
                            }
                        }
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

            // Tauri 2.0 doesn't expose a minimize event, so poll instead.
            // This task runs for the app lifetime; tokio cleans it up on exit.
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

#[cfg(test)]
mod tests {
    use super::{
        get_startup_window_presentation, is_window_geometry_within_monitor,
        parse_persisted_window_behavior, parse_persisted_window_geometry, should_close_to_tray,
        should_restore_window_geometry, MonitorBounds, PersistedWindowGeometry,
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
    fn parse_persisted_window_geometry_accepts_json_payload() {
        assert_eq!(
            parse_persisted_window_geometry(r#"{"x":120,"y":80,"width":900,"height":700}"#),
            Some(PersistedWindowGeometry {
                x: 120,
                y: 80,
                width: 900,
                height: 700,
            })
        );
    }

    #[test]
    fn window_geometry_restore_requires_geometry_to_fit_monitor_bounds() {
        let geometry = PersistedWindowGeometry {
            x: -1400,
            y: 80,
            width: 1000,
            height: 700,
        };
        let monitor = MonitorBounds {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
        };

        assert!(is_window_geometry_within_monitor(&geometry, &monitor));
    }

    #[test]
    fn window_geometry_restore_rejects_out_of_bounds_positions() {
        let geometry = PersistedWindowGeometry {
            x: 1850,
            y: 200,
            width: 400,
            height: 300,
        };
        let monitors = [MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }];

        assert!(!should_restore_window_geometry(&geometry, &monitors));
    }

    #[test]
    fn window_geometry_restore_rejects_zero_sized_windows() {
        let geometry = PersistedWindowGeometry {
            x: 200,
            y: 160,
            width: 0,
            height: 720,
        };
        let monitors = [MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }];

        assert!(!should_restore_window_geometry(&geometry, &monitors));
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
